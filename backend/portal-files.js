import { readFile } from 'node:fs/promises';

const contentTypes = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  png: 'image/png',
};

export async function servePortalFile(path, request, response, portal = {}) {
  if (!['GET', 'HEAD'].includes(request.method)) return false;
  const file = path === '/' ? 'index.html' : path.slice(1);
  if (!/^(?:(?:assets|css|js)\/[a-z0-9_-]+\.(?:css|js|png)|[a-z0-9_-]+\.html)$/i.test(file)) return false;

  let content;
  try {
    content = file === 'js/config.js'
      ? `window.MEMBER_API_BASE_URL = ""; window.MEMBER_PORTAL_SETTINGS = ${JSON.stringify(portal)};`
      : await readFile(new URL(`../member-website/${file}`, import.meta.url));
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    response.writeHead(500);
    response.end();
    return true;
  }
  response.writeHead(200, { 'Content-Type': contentTypes[file.split('.').at(-1)] });
  response.end(request.method === 'HEAD' ? undefined : content);
  return true;
}
