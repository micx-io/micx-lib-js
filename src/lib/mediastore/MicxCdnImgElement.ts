import {MicxImageUrlDecoderV2, MicxImageUrlDecoderV2Result} from "./MicxImageUrlDecoderV2";
import {MicxImageUrlEncoderV2} from "./MicxImageUrlEncoderV2";
import {Logger} from "@trunkjs/browser-utils";
import {ImageSizeAdjustParser} from "./ImageSizeAdjustParser";

/** One CDN source and its progressively loaded resolution, for IMG or background. */
export class MicxCdnImgElement {
  private readonly originalUrl: string;
  private readonly base: string;
  private readonly suffix: string;
  private readonly dimensions: MicxImageUrlDecoderV2Result;
  private readonly widths: number[];
  private readonly ratio: number;
  private readonly image?: HTMLImageElement;
  private readonly originalBackground: string;
  private readonly originalBackgroundPriority: string;
  private loadedWidth = 0;
  private loadedUrl?: string;
  private failedUrl?: string;
  private previewAttempted = false;
  private cancelLoad?: () => void;

  constructor(public readonly element: HTMLElement, public readonly source: string,
              private readonly logger: Logger, private readonly onReady: () => void) {
    this.image = element instanceof HTMLImageElement ? element : undefined;
    this.originalBackground = element.style.getPropertyValue("background-image");
    this.originalBackgroundPriority = element.style.getPropertyPriority("background-image");
    this.originalUrl = new URL(source, element.baseURI).href;
    const match = this.originalUrl.match(/^(.*?\/)(v2\/[^?#]+)([?#].*)?$/);
    if (!match) throw new Error("Invalid CDN image URL");

    this.base = match[1];
    this.suffix = match[3] || "";
    this.dimensions = MicxImageUrlDecoderV2.decode(match[2]);
    this.widths = this.dimensions.widths.map(Number)
      .filter(width => Number.isFinite(width) && width > 0)
      .sort((a, b) => a - b);
    const [width, height] = this.dimensions.aspectRatio.split("/").map(Number);
    this.ratio = width / height;
    if (!this.widths.length || !Number.isFinite(this.ratio) || this.ratio <= 0) {
      throw new Error("Invalid CDN image dimensions: " + this.dimensions.filename);
    }

    if (this.image) {
      this.setImageDimensions();
      this.image.classList.add("micx-image-loader");
      if (!this.image.hasAttribute("alt")) {
        this.image.alt = this.dimensions.filename;
      }
      // An already downloaded source or variant can serve as the preview.
      if (this.image.complete && this.image.naturalWidth > 0 &&
          (this.image.src === this.originalUrl ||
            this.widths.some(w => this.image.src === this.variantUrl(w)))) {
        this.loadedUrl = this.image.src;
        this.loadedWidth = this.image.naturalWidth;
      }
    }
  }

  get eager(): boolean {
    return this.image ? this.image.loading === "eager" :
      this.element.getAttribute("data-background-loading") === "eager";
  }

  dispose(): void {
    this.cancelLoad?.();
    this.cancelLoad = undefined;
    if (this.image) {
      this.image.classList.remove("micx-image-loader", "loaded");
    } else {
      this.element.style.setProperty("background-image", this.originalBackground,
        this.originalBackgroundPriority);
    }
  }

  retry(): void {
    this.failedUrl = undefined;
  }

  reload(defaultAdjustment: number): void {
    if (this.cancelLoad || !this.element.isConnected) return;

    const required = this.requiredWidth();
    if (required === 0) return; // Hidden or not yet laid out.
    if (required === undefined || this.dimensions.extensions.includes("svg")) {
      // Intrinsic CSS sizing and SVG must retain the original source.
      if (this.loadedUrl !== this.originalUrl && this.failedUrl !== this.originalUrl) {
        this.load(this.originalUrl);
      } else if (this.loadedUrl === this.originalUrl) {
        this.markLoaded();
      }
      return;
    }

    let adjustment = defaultAdjustment;
    const customAdjustment = this.element.getAttribute("data-size-adjust");
    if (customAdjustment) {
      try {
        adjustment = new ImageSizeAdjustParser(customAdjustment).getSizeAdjustment();
      } catch (error) {
        this.logger.error("Invalid data-size-adjust for " + this.dimensions.filename,
          customAdjustment, error);
      }
    }

    const target = this.bestWidth(Math.ceil(required * adjustment));
    if (this.loadedWidth >= target) {
      this.markLoaded();
      return;
    }

    const smallest = this.widths[0];
    const preview = !this.eager && !this.previewAttempted && !this.loadedWidth &&
      target >= smallest * 2;
    this.previewAttempted = true;
    const width = preview ? smallest : target;
    // Do not restart an original request already initiated by the HTML parser.
    const url = preview && this.image?.src === this.originalUrl
      ? this.originalUrl : this.variantUrl(width);
    if (this.failedUrl === url) return;
    this.logger.debug("CDN image " + this.dimensions.filename + ": " +
      (preview ? "preview " : "target ") + width + "px (required " +
      Math.ceil(required * adjustment) + "px)");
    this.load(url, url === this.originalUrl ? undefined : width);
  }

  private markLoaded(): void {
    if (this.image && !this.image.classList.contains("loaded")) {
      this.image.classList.add("loaded");
    }
  }

  private bestWidth(required: number): number {
    return this.widths.find(width => width >= required) ?? this.widths[this.widths.length - 1];
  }

  private variantUrl(width: number): string {
    const encoder = new MicxImageUrlEncoderV2(this.dimensions.id, this.dimensions.filename);
    encoder.setReatio(this.dimensions.aspectRatio);
    encoder.addWidth(width);
    encoder.setExtensions(this.dimensions.extensions);
    return this.base + encoder.toString() + this.suffix;
  }

  private setImageDimensions(): void {
    const image = this.image!;
    const width = Number(image.getAttribute("width"));
    const height = Number(image.getAttribute("height"));
    const fallback = this.bestWidth(window.innerWidth || document.documentElement.clientWidth);
    const w = width > 0 ? width : height > 0 ? height * this.ratio : fallback;
    if (!image.hasAttribute("width")) image.width = Math.max(1, Math.round(w));
    if (!image.hasAttribute("height")) image.height = Math.max(1, Math.round(w / this.ratio));
  }

  private requiredWidth(): number | undefined {
    const style = getComputedStyle(this.element);
    const px = (value: string): number => parseFloat(value) || 0;
    let width = this.element.clientWidth;
    let height = this.element.clientHeight;
    if (!width || !height) return 0;

    // clientWidth/Height are padding-box sizes, independent of CSS transforms.
    const origin = this.image ? "content-box" : style.backgroundOrigin;
    if (origin === "content-box") {
      width -= px(style.paddingLeft) + px(style.paddingRight);
      height -= px(style.paddingTop) + px(style.paddingBottom);
    } else if (origin === "border-box") {
      width += px(style.borderLeftWidth) + px(style.borderRightWidth);
      height += px(style.borderTopWidth) + px(style.borderBottomWidth);
    }
    if (!this.image && style.backgroundAttachment === "local") return undefined;
    if (!this.image && style.backgroundAttachment === "fixed") {
      width = document.documentElement.clientWidth;
      height = document.documentElement.clientHeight;
    }
    if (width <= 0 || height <= 0) return 0;

    const fit = this.image ? (style.objectFit || "fill") : style.backgroundSize.trim();
    if (fit === "cover" || fit === "fill") return Math.max(width, height * this.ratio);
    if (fit === "contain") return Math.min(width, height * this.ratio);
    if (this.image) return undefined; // none/scale-down depend on intrinsic size.

    // Explicit CSS background-size, e.g. 100% auto or 320px 200px.
    const [x, y = "auto", extra] = fit.split(/\s+/);
    if (extra) return undefined;
    const resolve = (value: string, size: number): number | undefined => {
      if (/^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(value)) return px(value) * size / 100;
      if (/^(?:\d+(?:\.\d+)?|\.\d+)px$/.test(value) || value === "0") return px(value);
      return undefined;
    };
    const w = resolve(x, width);
    const h = resolve(y, height);
    if (x === "auto" && h !== undefined) return h * this.ratio;
    if (y === "auto" && w !== undefined) return w;
    if (w !== undefined && h !== undefined) return Math.max(w, h * this.ratio);
    return undefined;
  }

  private load(url: string, width?: number): void {
    const image = this.image ?? new Image();
    const isCurrent = () => this.element.isConnected &&
      (this.image ? this.element.getAttribute("data-src") :
        this.element.getAttribute("data-background-src")) === this.source;
    const cleanup = () => {
      image.removeEventListener("load", loaded);
      image.removeEventListener("error", failed);
    };
    const finish = (success: boolean) => {
      cleanup();
      this.cancelLoad = undefined;
      if (!isCurrent()) return;

      if (success) {
        if (!this.image) {
          this.element.style.backgroundImage = 'url("' + url.replace(/["\\]/g, "\\$&") + '")';
        }
        this.loadedUrl = url;
        this.loadedWidth = width ?? image.naturalWidth;
        this.failedUrl = undefined;
      } else {
        this.failedUrl = url;
        this.logger.error("Failed to load CDN image " + this.dimensions.filename +
          " (" + (width ?? "original") + ")");
        if (this.image && this.loadedUrl && this.image.src !== this.loadedUrl) {
          this.image.src = this.loadedUrl;
        }
      }
      // Re-measure after preview or upgrade; only request a larger variant if needed.
      this.onReady();
    };
    const loaded = () => {
      if (image.src === url && image.naturalWidth > 0) finish(true);
    };
    const failed = () => {
      if (image.src === url) finish(false);
    };

    this.cancelLoad = cleanup;
    image.addEventListener("load", loaded);
    image.addEventListener("error", failed);
    if (image.src !== url) {
      image.src = url;
    } else if (image.complete) {
      if (image.naturalWidth > 0) loaded();
      else failed();
    }
  }
}
