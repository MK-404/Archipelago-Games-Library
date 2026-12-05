// Local preview server, behaves like GitHub Pages: folders serve their index.html, unknown paths get 404.html.
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = 8080;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp',
    '.jpg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.xml': 'application/xml', '.txt': 'text/plain', '.woff2': 'font/woff2' };

function send(res, status, file) {
    fs.readFile(file, (err, content) => {
        if (err) { res.writeHead(404); res.end('404 Not Found'); return; }
        res.writeHead(status, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
        res.end(content);
    });
}

http.createServer((req, res) => {
    let rel;
    try { rel = decodeURIComponent(req.url.split('?')[0]); } catch { rel = '/'; }
    const file = path.join(ROOT, path.normalize(rel));
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    fs.stat(file, (err, st) => {
        if (!err && st.isDirectory()) {
            if (!rel.endsWith('/')) { res.writeHead(301, { Location: rel + '/' }); res.end(); return; }
            return send(res, 200, path.join(file, 'index.html'));
        }
        if (!err) return send(res, 200, file);
        const fallback = path.join(ROOT, '404.html');
        send(res, 404, fs.existsSync(fallback) ? fallback : path.join(ROOT, 'index.html'));
    });
}).listen(PORT, () => console.log(`Server running at http://localhost:${PORT}/`));
