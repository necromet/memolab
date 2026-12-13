# Shared UI

`identity-icons` provides bundled technology and provider logos, file-format
icons, and icons for recognized link destinations. Icons are decorative; keep
the visible text label alongside them. Import `@memolab/ui/identity-icons.css`
in the app stylesheet for brand colors that adapt to each app's theme.

Exports `SiteLinks`, `SiteFooter`, and a controlled `ThemeToggle`, plus
`@memolab/ui/tokens.css` and `@memolab/ui/chrome.css`. Components use plain React
and namespaced CSS with no global reset, animation framework, or Tailwind
dependency. Both apps adopt the tokens and chrome while keeping their UI kits.

The portfolio maps its accent and monospace font to the shared tokens. The lab
keeps configurable theme presets and adopts the common links/footer/theme switch
on its mode selector. Theme choices remain local to each origin.

## Notes documents

`@memolab/ui/note-document` renders saved Notes documents for public readers.
Import `@memolab/ui/note-document.css` for document formatting; the lab editor
imports the same stylesheet. `note-document-data` contains the shared legacy
block conversion, `note-icons` contains the page/callout icon catalogue, and
`note-chart` renders the chart plots used in both apps. These entry points do
not import lab services or issue authenticated API requests.

`note-code-data` provides the shared lowlight grammars, language aliases and safe
token trees. `note-code` renders code blocks with copy/wrapping controls and the
native textarea overlay used by editable SQL and Python cells. `note-controls`
provides accessible Radix popovers and clipboard feedback. Their styles live in
`note-document.css` and respect reduced motion and each app's light/dark theme.
