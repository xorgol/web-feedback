# Web Feedback

A browser extension for Chrome and Firefox. Reviewers use it to leave feedback directly on a web page, and the developer gets a report they can act on.


![Feedback pinned to a page, with the feedback list open](docs/overview.png)

- **📍 Comment on an element**: click anything on the page and pin a numbered note to it.
- **💬 Comment on text**: select text and click *Comment*. The text stays highlighted.
- **✏️ Edit the page**: click an element to change its text in place, or its colour, background, font size, weight, alignment, padding, margin, width or corner radius. You can also hide it or add any CSS. Changes apply live and are saved as *suggested changes*. The report shows the text before and after, plus a CSS rule ready to paste.
- **👁 Changes**: switch between the original page and the page with your edits.
- Each note has a category (Bug, Suggestion, Question, Praise), can be resolved, and can carry a screenshot.
- Feedback is saved per page (origin + path + query) in the browser. It comes back when you reopen the annotator, and edits are applied again.

### Suggest a change by editing the page

![Editing a heading's text, colour and weight live](docs/edit.png)

### Comment on any element

![Pinning a bug report to the cart link](docs/comment.png)

## Getting feedback to the developer

From the in-page sidebar (☰) for one page, or from the toolbar popup for every page:

| Export | Use |
| --- | --- |
| **HTML report** | A single self-contained file with screenshots, before/after diffs and CSS. Easiest to share. |
| **Annotated page** | The page itself as one HTML file: your edits applied, highlights in place, numbered pins and the feedback list built in, and an *Original / With changes* toggle. The developer opens it in any browser. |
| **Copy Markdown / .md** | Paste into a GitHub/GitLab/Jira issue or a chat. |
| **.json** | For tools. The format is shown on the settings page. |
| **Send** | POSTs the JSON report to a webhook you set in Settings, with an optional bearer token. |

The annotated page, as the developer sees it:

![The exported annotated page with pins, the feedback list and the changes toggle](docs/annotated.png)

The HTML report:

<img src="docs/report.png" alt="The exported HTML report: comments, screenshot, before/after text and suggested CSS" width="640">

## Install from a release

Download the zip for your browser from the [latest release](https://github.com/xorgol/web-feedback/releases/latest).

- **Chrome / Edge / Brave:** unzip it, open `chrome://extensions`, turn on *Developer mode*, click *Load unpacked*, and choose the unzipped folder.
- **Firefox (140+):** if the release has a signed `.xpi`, open it in Firefox to install it permanently. Otherwise open `about:debugging#/runtime/this-firefox`, click *Load Temporary Add-on…*, and choose the zip. Temporary add-ons are removed when Firefox restarts.

## Build

You need Node 18 or later. There are no npm dependencies.

```bash
npm run build
```

The build creates `dist/chrome/` and `dist/firefox/`, plus a `.zip` of each ready for the stores. Icons are already in `src/icons`. To redraw them, run `npm run icons`. To regenerate the README screenshots from `test/demo.html` with headless Chrome, run `npm run screenshots`.

## Load it unpacked

**Chrome / Edge / Brave:** open `chrome://extensions`, turn on *Developer mode*, click *Load unpacked*, and choose `dist/chrome`.

**Firefox (140+):** open `about:debugging#/runtime/this-firefox`, click *Load Temporary Add-on…*, and choose `dist/firefox/manifest.json`.

## Signing and releasing

Firefox only installs add-ons permanently if Mozilla has signed them. This project uses the **unlisted** channel: Mozilla signs the package automatically, usually within minutes, and you distribute the `.xpi` yourself on GitHub. Nothing is published on addons.mozilla.org.

The Firefox add-on ID is `web-feedback@xorgol.github.io`. Mozilla ties every signed version to it, so it must never change.

**One-time setup**

1. Sign in at [addons.mozilla.org](https://addons.mozilla.org/developers/) and accept the developer agreement.
2. Create API credentials at [Manage API Keys](https://addons.mozilla.org/developers/addon/api/key/). You get a *JWT issuer* and a *JWT secret*.
3. For automatic releases, store them as repository secrets:
   ```bash
   gh secret set AMO_JWT_ISSUER
   ```
   ```bash
   gh secret set AMO_JWT_SECRET
   ```

**Release** (with GitHub Actions)

Bump the version and push the tag. The [release workflow](.github/workflows/release.yml) builds both packages, lints and signs the Firefox one, and creates a GitHub release with the signed `.xpi` and both zips.

```bash
npm version minor && git push --follow-tags
```

Mozilla never signs the same version twice, so every release needs a new version number.

**Sign locally instead**

```bash
WEB_EXT_API_KEY=<JWT issuer> WEB_EXT_API_SECRET=<JWT secret> npm run sign:firefox
```

The signed `.xpi` goes to `dist/signed/`. To check the package against Mozilla's rules without signing it, run `npm run lint:firefox`.

**Chrome** has no self-signing. To publish there, register at the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole) (one-time $5 fee) and upload `dist/web-feedback-chrome-<version>.zip` for review.

## Use

Click the toolbar icon, then **Start annotating**, or press **Alt+Shift+F**. On the page:

| Key | Action |
| --- | --- |
| `C` | Comment mode |
| `E` | Edit mode |
| `L` | Feedback list |
| `Esc` | Cancel, leave the mode, or close the list |
| `Ctrl/⌘+Enter` | Save the open note |

Closing the annotator puts the page back the way it was. Your edits are kept and come back the next time you open it.

## Permissions

| Permission | Why |
| --- | --- |
| `activeTab`, `scripting` | Run the annotator only on the tab where you start it. There is no access to all sites. |
| `storage`, `unlimitedStorage` | Keep feedback and screenshots on your machine. |
| `downloads` | Save the reports. |
| optional host permission | Asked for only for your webhook's site, when you save one. |

## Layout

```
src/
  background.js          injects the annotator, takes screenshots, downloads, webhook
  content/annotator.js   in-page UI (Shadow DOM): pins, highlights, edits, sidebar
  content/snapshot.js    "Annotated page" export and the viewer embedded in it
  shared/report.js       HTML / Markdown / JSON report builders
  popup/                 toolbar popup: start/stop, all pages, export
  options/               reviewer name, webhook, defaults
scripts/build.mjs        per-browser manifests → dist/
.github/workflows/       release: build, sign the Firefox package, publish
```

## Limits

- Browsers don't let extensions run on built-in pages (`chrome://`, `about:`, the extension stores).
- Notes are tied to CSS selectors and quoted text. If the page's structure changes a lot, a note can lose its element. It then shows with a dashed border at its saved position.
- A text edit replaces the element's inner HTML, so it is best suited to text-like elements (headings, paragraphs, buttons, labels).
- Elements inside iframes and other shadow roots can't be targeted yet.
- The annotated page is a static copy. The page's scripts are removed, so menus and other interactive parts don't work. Stylesheets, images and fonts still load from the live site, so it looks best while that site is reachable. Password, payment and hidden form values aren't copied.

## License

[MIT](LICENSE)
