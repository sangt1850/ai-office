// Tiny HTTP server used by dev server tests: node fake-devserver.mjs <port> [crash]
import http from 'node:http';
const port = Number(process.argv[2]);
if (process.argv[3] === 'crash') {
  console.error('Exception in thread "main" java.lang.IllegalStateException: boom');
  process.exit(3);
}
console.log('starting fake server 한글 출력');
http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"status":"UP"}'); })
  .listen(port, '127.0.0.1', () => console.log(`listening on ${port}`));
