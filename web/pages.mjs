// The Explore page is filled in from page.html; the old addresses
// (index.html, examples.html) become small redirect pages to it.

// `version` stamps the stylesheet and script links (see stamp.mjs).
export function renderPage(template, version = "dev") {
  const values = { VERSION: version };
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (match, key) => {
    if (!(key in values)) throw new Error(`page.html has an unknown placeholder ${match}`);
    return values[key];
  });
}

function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// A page that sends the browser on to `target` at once, with a link for the
// rare browser that doesn't follow the refresh. No script.
export function redirectPage(target, title) {
  const url = escapeHtml(target);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="refresh" content="0; url=${url}">
  <title>${escapeHtml(title)}</title>
</head>
<body>
  <p>CloudVane has moved to one page: <a href="${url}">open the explorer</a>.</p>
</body>
</html>
`;
}
