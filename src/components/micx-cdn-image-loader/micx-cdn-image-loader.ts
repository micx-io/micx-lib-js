import {Debouncer, LoggingMixin, waitForDomContentLoaded} from "@trunkjs/browser-utils";
import {MicxImageUrlDecoderV2} from "../../lib/mediastore/MicxImageUrlDecoderV2";
import {ImageSizeAdjustParser} from "../../lib/mediastore/ImageSizeAdjustParser";
import {MicxCdnImgElement} from "../../lib/mediastore/MicxCdnImgElement";


export class MicxCdnImageLoader extends LoggingMixin(HTMLElement) {
  static get observedAttributes() {
    return ["default-size-adjust"];
  }

  private _observer?: MutationObserver;
  private _sources = new WeakMap<HTMLImageElement, string>();
  private readonly _debounceResize = new Debouncer(500, 1000);

  private _imageDefaultSizeAdjustment = 1;

  private _windowWidth = window.innerWidth;

  private onResize = async ()=> {
    await this._debounceResize.wait();
    if (!this.isConnected || this._windowWidth === window.innerWidth) {
      return;
    }
    this._windowWidth = window.innerWidth;
    this.updateDefaultSizeAdjustment();
    this.log("Resize event detected, reprocessing images");
    this.querySelectorAll("img").forEach(img => this.processImage(img, true));
  }


  async connectedCallback() {
    this.debug("MicxCdnImageLoader connected to DOM");
    await waitForDomContentLoaded();
    if (!this.isConnected) return;
    this._windowWidth = window.innerWidth;
    this.updateDefaultSizeAdjustment();

    // Start observing when connected
    this.startObserving();

    window.addEventListener("resize", this.onResize);
  }

  disconnectedCallback() {
    this.stopObserving();
    window.removeEventListener("resize", this.onResize);
  }

  /**
   * Observe added images and source changes in the light DOM.
   * Batch each mutation delivery and ignore the loader's own source writes.
   */
  public startObserving(): void {
    if (this._observer) return;

    this._observer = new MutationObserver(records => {
      const added = new Set<HTMLImageElement>();
      const changed = new Map<HTMLImageElement, boolean>();

      for (const record of records) {
        if (record.type === "attributes") {
          if (record.target instanceof HTMLImageElement) {
            // Explicitly reassigning data-src requests a fresh size calculation.
            const refresh = record.attributeName === "data-src" &&
              record.oldValue === record.target.getAttribute("data-src");
            changed.set(record.target, refresh || changed.get(record.target) === true);
          }
          continue;
        }

        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node instanceof HTMLImageElement) {
            added.add(node);
          } else {
            node.querySelectorAll("img").forEach(img => added.add(img));
          }
        }
      }

      for (const img of added) {
        if (this.contains(img)) this.processImage(img, true);
      }
      for (const [img, refresh] of changed) {
        if (!added.has(img) && this.contains(img)) this.processImage(img, refresh);
      }
    });

    this._observer.observe(this, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ["data-src", "src"],
    });

    this.querySelectorAll("img").forEach(img => this.processImage(img, true));
  }

  public stopObserving(): void {
    this._observer?.disconnect();
    this._observer = undefined;
  }


  private updateDefaultSizeAdjustment(): void {
    let attrSizeAdjust = this.getAttribute("default-size-adjust");
    if (! attrSizeAdjust) {
      this._imageDefaultSizeAdjustment = 1; // default
      return;
    }

    try {
      this._imageDefaultSizeAdjustment = (new ImageSizeAdjustParser(attrSizeAdjust)).getSizeAdjustment();
    } catch (e) {
      this.error("Failed to parse default-size-adjust=", attrSizeAdjust , e);
      this._imageDefaultSizeAdjustment = 1; // Fallback to default size adjustment
    }

  }


  attributeChangedCallback(name : string, oldValue: any, newVal: any): void {
    this.debug("Properties changed:", name);
    if (name === "default-size-adjust") {
      this.updateDefaultSizeAdjustment();
    }
  }


  private processImage(image: HTMLImageElement, force = false): void {
    const source = image.getAttribute("data-src") || image.src || "";
    const previous = this._sources.get(image);

    if (!MicxImageUrlDecoderV2.isCdnImage(source)) {
      this._sources.delete(image);
      MicxCdnImgElement.cancel(image);
      return;
    }
    if (!force && previous === source) return;

    try {
      const originalUrl = new URL(source, image.baseURI).href;
      if (!image.hasAttribute("loading")) {
        image.setAttribute("loading", "lazy");
      }
      if (image.getAttribute("data-src") !== source) {
        image.setAttribute("data-src", source);
      }
      if (previous !== source) {
        MicxCdnImgElement.cancel(image);
        if (image.src !== originalUrl) image.src = originalUrl;
      }

      this._sources.set(image, source);
      new MicxCdnImgElement(image, this._imageDefaultSizeAdjustment, this.getLogger());
    } catch (error) {
      MicxCdnImgElement.cancel(image);
      this.error("Failed to process CDN image:", source, image, error);
    }
  }
}

customElements.define("micx-cdn-image-loader", MicxCdnImageLoader);
