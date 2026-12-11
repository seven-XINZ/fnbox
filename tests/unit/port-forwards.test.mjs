import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNatForwardRules } from '../../app/server/dist/domain/port-forwards.js';

test('端口转发解析器提取 DNAT 与 REDIRECT 规则', () => {
  const rules = parseNatForwardRules(`
-P PREROUTING ACCEPT
-A PREROUTING -i eth0 -p tcp -m tcp --dport 8080 -j DNAT --to-destination 192.168.3.20:80
-A PREROUTING -p tcp --dport 8443 -j REDIRECT --to-ports 443
-A OUTPUT -p tcp -j ACCEPT
`);

  assert.equal(rules.length, 2);
  assert.equal(rules[0].chain, 'PREROUTING');
  assert.equal(rules[0].protocol, 'tcp');
  assert.equal(rules[0].incomingInterface, 'eth0');
  assert.equal(rules[0].target, '192.168.3.20:80');
  assert.equal(rules[1].target, 'REDIRECT:443');
});

test('端口转发解析器忽略非转发链规则', () => {
  assert.deepEqual(parseNatForwardRules('-A INPUT -p tcp -j ACCEPT'), []);
});
