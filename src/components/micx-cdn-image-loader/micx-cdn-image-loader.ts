import {LoggingMixin, waitForDomContentLoaded} from "@trunkjs/browser-utils";
import {MicxImageUrlDecoderV2} from "../../lib/mediastore/MicxImageUrlDecoderV2";
import {ImageSizeAdjustParser} from "../../lib/mediastore/ImageSizeAdjustParser";
import {MicxCdnImgElement} from "../../lib/mediastore/MicxCdnImgElement";

const selector = "img, [data-background-src]";

interface ManagedImage {
  loader: MicxCdnImgElement;
  active: boolean;
}

export class MicxCdnImageLoader extends LoggingMixin(HTMLElement) {
  static get observedAttributes() {
    return ["default-size-adjust"];
  }

  private observer?: MutationObserver;
  private resizeObserver?: ResizeObserver;
  private intersectionObserver?: IntersectionObserver;
  private readonly images = new Map<HTMLElement, ManagedImage>();
  private readonly pending = new Set<HTMLElement>();
  private frame?: number;
  private defaultAdjustment = 1;

  private onResize = () => {
    this.updateDefaultSizeAdjustment();
    this.images.forEach((_, element) => this.schedule(element));
  };

  async connectedCallback() {
    await waitForDomContentLoaded();
    if (this.isConnected) this.startObserving();
  }

  disconnectedCallback() {
    this.stopObserving();
  }

  public startObserving(): void {
    if (this.observer) return;

    this.updateDefaultSizeAdjustment();
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(entries => {
        for (const entry of entries) this.schedule(entry.target as HTMLElement);
      });
    }
    if (typeof IntersectionObserver !== "undefined") {
      this.intersectionObserver = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) this.activate(entry.target as HTMLElement);
        }
      }, {rootMargin: "200px"});
    }

    this.observer = new MutationObserver(records => this.processMutations(records));
    this.observer.observe(this, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-src", "src", "srcset", "data-background-src",
        "data-size-adjust", "loading", "data-background-loading", "class", "style",
        "width", "height"],
    });
    this.scan(this);
    window.addEventListener("resize", this.onResize);
  }

  public stopObserving(): void {
    this.observer?.disconnect();
    this.observer = undefined;
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    this.intersectionObserver?.disconnect();
    this.intersectionObserver = undefined;
    window.removeEventListener("resize", this.onResize);
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.pending.clear();
    this.images.forEach(entry => entry.loader.dispose());
    this.images.clear();
  }

  attributeChangedCallback(name: string): void {
    if (name === "default-size-adjust") this.onResize();
  }

  private updateDefaultSizeAdjustment(): void {
    try {
      this.defaultAdjustment = new ImageSizeAdjustParser(
        this.getAttribute("default-size-adjust")).getSizeAdjustment();
    } catch (error) {
      this.error("Invalid default-size-adjust", this.getAttribute("default-size-adjust"), error);
      this.defaultAdjustment = 1;
    }
  }

  private owns(element: HTMLElement): boolean {
    return this.contains(element) && element.closest("micx-cdn-image-loader") === this;
  }

  private scan(node: Element): void {
    if (node instanceof HTMLElement && node !== this && node.matches(selector)) {
      this.process(node);
    }
    node.querySelectorAll<HTMLElement>(selector).forEach(element => this.process(element));
  }

  private processMutations(records: MutationRecord[]): void {
    const changed = new Set<HTMLElement>();
    const added = new Set<Element>();
    let removed = false;

    for (const record of records) {
      if (record.type === "childList") {
        removed ||= record.removedNodes.length > 0;
        record.addedNodes.forEach(node => {
          if (node instanceof Element) added.add(node);
        });
      } else if (record.target instanceof HTMLElement) {
        const element = record.target;
        if (record.attributeName === "class" || record.attributeName === "style") {
          // A class on an ancestor can change fit without changing the box size.
          this.schedule(element);
          if (element.childElementCount) {
            this.images.forEach((_, target) => {
              if (target !== element && element.contains(target)) this.schedule(target);
            });
          }
        } else {
          changed.add(element);
          if (record.attributeName === "data-src" ||
              record.attributeName === "data-background-src") {
            this.images.get(element)?.loader.retry();
          }
        }
      }
    }

    if (removed) {
      this.images.forEach((_, element) => {
        if (!this.owns(element)) this.remove(element);
      });
    }
    added.forEach(node => this.scan(node));
    changed.forEach(element => this.process(element));
  }

  private process(element: HTMLElement): void {
    if (!this.owns(element) || element === this) return;
    const image = element instanceof HTMLImageElement ? element : undefined;
    const source = image ? image.getAttribute("data-src") || image.src :
      element.getAttribute("data-background-src") || "";
    const previous = this.images.get(element);

    // Native responsive sources own their own resolution selection.
    if (!MicxImageUrlDecoderV2.isCdnImage(source) ||
        (image && (image.hasAttribute("srcset") || image.closest("picture")))) {
      if (previous) this.remove(element);
      return;
    }

    if (previous?.loader.source === source) {
      if (previous.loader.eager) this.activate(element);
      this.schedule(element);
      return;
    }

    if (previous) this.remove(element);

    try {
      if (image) {
        if (!image.hasAttribute("loading")) image.loading = "lazy";
        if (!image.hasAttribute("data-src") || image.getAttribute("data-src") === "") {
          image.setAttribute("data-src", source);
        }
      }

      const loader = new MicxCdnImgElement(element, source, this.getLogger(),
        () => this.schedule(element));
      this.images.set(element, {loader, active: false});
      this.resizeObserver?.observe(element);
      if (loader.eager || previous?.active || !this.intersectionObserver) {
        this.activate(element);
      } else {
        this.intersectionObserver.observe(element);
      }
    } catch (error) {
      this.error("Failed to initialize CDN image", element, error);
    }
  }

  private activate(element: HTMLElement): void {
    const entry = this.images.get(element);
    if (!entry || entry.active) return;
    entry.active = true;
    this.intersectionObserver?.unobserve(element);
    this.schedule(element);
  }

  private remove(element: HTMLElement): void {
    this.resizeObserver?.unobserve(element);
    this.intersectionObserver?.unobserve(element);
    this.pending.delete(element);
    this.images.get(element)?.loader.dispose();
    this.images.delete(element);
  }

  private schedule(element: HTMLElement): void {
    if (!this.images.get(element)?.active) return;
    this.pending.add(element);
    if (this.frame !== undefined) return;

    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      const targets = Array.from(this.pending);
      this.pending.clear();
      for (const target of targets) {
        if (this.owns(target)) this.images.get(target)?.loader.reload(this.defaultAdjustment);
      }
    });
  }
}

customElements.define("micx-cdn-image-loader", MicxCdnImageLoader);
