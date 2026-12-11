# micx-lib-js

## General

### Usage

Setting the global Subscription Id:

```javascript
<html>
<head>
    <script>
        window["micx_subscription_id"] = "Subscritpion Id";
    </script>
```

### Development / Build

Dieses Paket nutzt Vite (Library Mode).

- Dev-Server (served `www/`): `npm run dev`
- Build (ESM + UMD nach `dist/`): `npm run build`
- Preview des Builds: `npm run preview`

## FormMailer

Send E-Mail from a Website to a E-Mail Address.

### Usage in Html Context

Observe all `<form data-micx-formmail-preset="preset-name" data-micx-formmail-sent-message="E-Mail erfolgreich gesendet!">` elements:

```html
<form data-micx-formmail-preset="preset-name" data-micx-formmail-sent-message="E-Mail erfolgreich gesendet!">
    <input type="text" name="name" placeholder="Name" data-invalidMsg="Bitte gültige E-Mail der Form name@domain.tld eingeben">
</form>
```

```javascript
(new MicxFormmailFacade()).observe();
```

### Api Access

```javascript
var formmail = Micx.formMailApi;
await formmail.sendData({
    "key": "value"
}, "preset-name");      
```

## CDN Image Loader

The `<micx-cdn-image-loader>` selects an available MICX CDN v2 resolution
for each image in its light DOM. It supports responsive IMG elements and
single-layer CSS background images without changing the configured crop.

### 1. Load responsive images

Import the package once in your application:

```typescript
import "@micx/lib-js";
```

```html
<micx-cdn-image-loader default-size-adjust=":2;1200:1">
  <img
    data-src="https://cdn.leuffen.de/leuffen/v2/abc123/d_gfedcba/hero.jpg_webp"
    alt="Hero"
    style="width: 100%; height: 600px; object-fit: cover">
</micx-cdn-image-loader>
```

The URL contains the image aspect ratio and available widths. For example,
`d_gfedcba` encodes 16:9 and widths from 260 to 2560 pixels.

Use `data-src` to avoid starting an unoptimized browser request before the
loader runs. Existing `src` URLs are detected and copied to `data-src` for
compatibility. Use `data-src` for subsequent source changes. Non-CDN images,
IMG elements with `srcset`, and images inside `picture` remain unmanaged.

The loader supplies missing width, height and alt attributes for IMG.
Explicit attributes and CSS sizing remain in control of the layout.

### 2. Load background images

Within the same loader, declare the source on a non-IMG background element:

```html
<div
  data-background-src="https://cdn.leuffen.de/leuffen/v2/abc123/d_gfedcba/hero.jpg_webp"
  style="width: 300px; height: 600px; background-size: cover;
         background-position: center; background-repeat: no-repeat">
</div>
```

This opt-in attribute manages the entire single-layer `background-image`
property. The loader does not scan stylesheets. Set the element dimensions
and background sizing in CSS. Removing the attribute restores the original
inline background-image value.

### 3. Resolution and loading behavior

| Setting | Effect |
|---|---|
| `default-size-adjust` | Default resolution multiplier (default: 1). |
| `data-size-adjust` | Per-image override, also for backgrounds. |
| `loading="eager"` | IMG: load target resolution without a preview. |
| `data-background-loading="eager"` | Background: same eager behavior. |

A multiplier can be a single positive number or a breakpoint list such as
`:2;480:1.5;1200:1`. Breakpoints use viewport width in CSS pixels. Use the
multiplier to account for pixel density or intentionally reduce resolution.

- Lazy images activate near the viewport. If the required CDN width is at
  least twice the smallest available width, the loader first loads a small
  preview, then the current target width. An already loaded image is reused.
- Eager images load the target directly. Prefer eager loading for critical
  above-the-fold images.
- Cover sizing uses max(box width, box height × image aspect ratio).
  Contain uses min(...); fill accounts for both axes.
- The IMG content box and the background positioning area
  (`background-origin`, including fixed attachment) determine the required
  resolution. Explicit background sizes in px or percent with optional
  auto on one axis are supported. Intrinsic sizing (`object-fit: none`,
  `scale-down`, or background-size auto auto), unsupported size expressions
  local background attachment and SVG retain the original URL.
- The multiplier is applied before selecting the smallest available CDN
  width that meets the requirement, capped at the largest available width.
- ResizeObserver rechecks layout changes, including height-only changes.
  The loader rechecks after each completed load and upgrades only when
  necessary. A previously loaded larger image is never downgraded during
  normal resizing. Failed upgrades retain the last successful image.
- Added elements and source/configuration changes are observed automatically.
  Hidden elements wait until they have measurable dimensions.

The loader uses standard DOM, CSS and observer APIs supported by current
Safari, Chrome and Firefox. Without ResizeObserver it falls back to window
resize; without IntersectionObserver it activates targets immediately
(native IMG lazy loading remains enabled).
