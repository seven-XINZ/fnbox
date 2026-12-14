import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSiteConfig } from '../../app/server/dist/domain/sites.js';

const sample = `
server {
    listen 4444 ssl proxy_protocol;
    server_name mr.xinz.fun;
    ssl_certificate /www/sites/mr.xinz.fun/ssl/fullchain.pem;
    location /api/ { proxy_pass http://192.168.3.20:8089; }
    root /www/sites/mr.xinz.fun/index;
}
`;

test('OpenResty 站点解析：域名、端口、TLS、上游与证书', () => {
  const rows = parseSiteConfig('mr.xinz.fun.conf', sample);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].domain, 'mr.xinz.fun');
  assert.match(rows[0].listen, /4444/);
  assert.equal(rows[0].tls, true);
  assert.equal(rows[0].upstream, 'http://192.168.3.20:8089');
  assert.equal(rows[0].certificate, '/www/sites/mr.xinz.fun/ssl/fullchain.pem');
  assert.equal(rows[0].file, 'mr.xinz.fun.conf');
});

test('OpenResty 站点解析：不会把 proxy_ssl_server_name 误判为 server_name', () => {
  const rows = parseSiteConfig('1p.xinz.fun.conf', `
server {
  listen 4444 ssl proxy_protocol;
  server_name 1p.xinz.fun;
  proxy_ssl_server_name on;
  proxy_pass https://127.0.0.1:26911;
}
`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].domain, '1p.xinz.fun');
});

test('OpenResty 站点解析：一个文件多个 server 块分别成行', () => {
  const rows = parseSiteConfig('multi.conf', `
server { listen 80; server_name a.example.com; root /srv/a; }
server { listen 443 ssl; server_name b.example.com; ssl_certificate /ssl/b.pem; proxy_pass http://10.0.0.2:8080; }
`);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((x) => x.domain), ['a.example.com', 'b.example.com']);
  assert.equal(rows[1].tls, true);
  assert.equal(rows[1].upstream, 'http://10.0.0.2:8080');
});

test('OpenResty 站点解析：无 server_name 时回退文件名，纯 upstream 块被跳过', () => {
  const rows = parseSiteConfig('default.conf', `
upstream backend { server 10.0.0.1:80; }
server { listen 80; root /srv/default; }
`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].domain, 'default');
  assert.equal(rows[0].tls, false);
  assert.equal(rows[0].upstream, '—');
  assert.equal(rows[0].root, '/srv/default');
});

test('OpenResty 站点解析：00-* 标记为全局配置，不计入业务站点', () => {
  const rows = parseSiteConfig('00-http-4443-redirect.conf', `
server { listen 8081 proxy_protocol; server_name _; return 301 https://$host$request_uri; }
`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].global, true);
  assert.equal(rows[0].domain, '00-http-4443-redirect');
});

test('OpenResty 站点解析：.conf.disabled 标记为停用，域名回退时去掉后缀', () => {
  const rows = parseSiteConfig('old-site.conf.disabled', `
server { listen 80; root /srv/old; }
`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].enabled, false);
  assert.equal(rows[0].global, false);
  assert.equal(rows[0].domain, 'old-site');
});
