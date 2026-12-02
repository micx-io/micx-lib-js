import {MicxImageUrlDecoderV2, MicxImageUrlDecoderV2Result} from "./MicxImageUrlDecoderV2";
import {MicxImageUrlEncoderV2} from "./MicxImageUrlEncoderV2";
import {sleep} from "../helper/functions";
import {Logger} from "@trunkjs/browser-utils";
import {ImageSizeAdjustParser} from "./ImageSizeAdjustParser";

const cdnWeakMap = new WeakMap<HTMLImageElement, MicxCdnImgElement>();

export class MicxCdnImgElement {
  private readonly base: string;
  private readonly suffix: string;
  private readonly source: string;
  private readonly origUri: string;
  private readonly dimensions: MicxImageUrlDecoderV2Result;
  private readonly widths: number[];
  private loadListeners?: AbortController;
  private sizeAdjustment: number;

  public constructor(public readonly image: HTMLImageElement, sizeAdjustment: number,
                     private logger: Logger) {
    this.source = image.getAttribute("data-src") || image.src;
    this.origUri = new URL(this.source, image.baseURI).href;
    const match = this.origUri.match(/^(.*?\/)(v2\/[^?#]+)([?#].*)?$/);
    if (!match) throw new Error("Invalid CDN image URL: " + this.origUri);

    this.base = match[1];
    this.suffix = match[3] || "";
    this.dimensions = MicxImageUrlDecoderV2.decode(match[2]);
    this.widths = this.dimensions.widths.map(Number)
      .filter(width => Number.isFinite(width) && width > 0)
      .sort((a, b) => a - b);
    if (!this.widths.length) throw new Error("No valid CDN image widths: " + this.origUri);

    const sizeAdjustAttr = image.getAttribute("data-size-adjust");
    if (sizeAdjustAttr) {
      try {
        sizeAdjustment = (new ImageSizeAdjustParser(sizeAdjustAttr)).getSizeAdjustment();
      } catch (e) {
        logger.error(`Failed to parse attribute 'data-size-adjust="${sizeAdjustAttr}"' for image`, image, e);
      }
    }
    this.sizeAdjustment = sizeAdjustment;

    cdnWeakMap.get(image)?.dispose();
    cdnWeakMap.set(image, this);
    this.setOptimalImageDimensions(this.dimensions);

    if (this.dimensions.extensions.includes("svg")) return;

    if (image.getAttribute("loading") === "eager") {
      void this.loadHiRes();
    } else {
      void image.decode().catch(() => {}).then(() => this.loadHiRes());
    }
  }

  public static cancel(image: HTMLImageElement): void {
    const current = cdnWeakMap.get(image);
    if (!current) return;
    current.dispose();
    cdnWeakMap.delete(image);
    image.style.backgroundImage = "none";
    image.classList.remove("micx-image-loader", "loaded");
  }

  private dispose(): void {
    this.loadListeners?.abort();
  }

  private isCurrent(): boolean {
    return this.image.isConnected &&
      cdnWeakMap.get(this.image) === this &&
      (this.image.getAttribute("data-src") || this.image.src) === this.source;
  }

  public reload(): void {
    void this.loadHiRes();
  }

  private bestWidth(required: number): number {
    return this.widths.find(width => width >= required) ?? this.widths[this.widths.length - 1];
  }

  private async loadHiRes(): Promise<void> {
    await sleep(40); // Allow layout to settle.
    if (!this.isCurrent() || this.dimensions.extensions.includes("svg")) return;

    const windowWidth = window.innerWidth || document.documentElement.clientWidth;
    const renderedWidth = this.image.getBoundingClientRect().width || windowWidth;
    const bestWidth = this.bestWidth(Math.round(renderedWidth * this.sizeAdjustment));

    this.logger.debug("MicxCdnImgElement: Best fitting width for " + this.dimensions.filename +
      " is " + bestWidth + "px (renderedWidth=" + renderedWidth +
      ", sizeAdjustment=" + this.sizeAdjustment + ")");

    const encoder = new MicxImageUrlEncoderV2(this.dimensions.id, this.dimensions.filename);
    encoder.setReatio(this.dimensions.aspectRatio);
    encoder.addWidth(bestWidth);
    encoder.setExtensions(this.dimensions.extensions);
    const url = this.base + encoder.toString() + this.suffix;

    this.loadListeners?.abort();
    if (this.image.src === url && this.image.complete && this.image.naturalWidth > 0) {
      this.image.style.backgroundImage = "none";
      this.image.classList.add("loaded");
      return;
    }

    const listeners = new AbortController();
    this.loadListeners = listeners;
    const options = {signal: listeners.signal, once: true};
    this.image.addEventListener("load", () => {
      if (this.isCurrent() && this.image.src === url) {
        this.image.style.backgroundImage = "none";
        this.image.classList.add("loaded");
      }
      listeners.abort();
    }, options);
    this.image.addEventListener("error", () => {
      listeners.abort();
    }, options);

    this.image.classList.remove("loaded");
    this.image.style.backgroundSize = "cover";
    this.image.style.backgroundImage = 'url("' + this.origUri.replace(/["\\]/g, "\\$&") + '")';
    if (this.image.src !== url) this.image.src = url;
  }

  private setOptimalImageDimensions(dimensions: MicxImageUrlDecoderV2Result): void {
    const [width, height] = dimensions.aspectRatio.split("/").map(Number);
    const aspectRatio = width / height;
    const w = this.bestWidth(window.innerWidth);
    this.image.setAttribute("width", w.toString());
    this.image.setAttribute("height", Math.round(w / aspectRatio).toString());
    this.image.classList.add("micx-image-loader");

    if (!this.image.hasAttribute("alt")) {
      this.image.setAttribute("alt", dimensions.filename);
    }
  }
}
