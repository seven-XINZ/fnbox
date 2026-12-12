import test from 'node:test';
import assert from 'node:assert/strict';

const mod = await import('../../app/server/dist/domain/media-stack-guides.js');
const { getMediaStackGuides, getMediaStackGuide } = mod;

test('MoviePilot 联动栈覆盖六个容器且结构完整', () => {
  const guides = getMediaStackGuides();
  assert.deepEqual(
    guides.map((guide) => guide.id),
    ['moviepilot', 'emby', 'qbittorrent', 'jackett', 'flaresolverr', 'subfinder-pro'],
  );

  for (const guide of guides) {
    assert.ok(guide.name && guide.role && guide.summary, `${guide.id} 缺少基础说明`);
    assert.ok(guide.officialImage, `${guide.id} 缺少镜像`);
    assert.ok(guide.network, `${guide.id} 缺少网络说明`);
    assert.ok(guide.defaultPorts.length > 0, `${guide.id} 缺少端口`);
    assert.ok(guide.officialDocs.length > 0, `${guide.id} 缺少官方/项目来源`);
    assert.ok(guide.prerequisites.length > 0, `${guide.id} 缺少前置条件`);
    assert.ok(guide.fields.length > 0, `${guide.id} 缺少明文字段`);
    assert.ok(guide.steps.length >= 3, `${guide.id} 缺少分步配置`);
    assert.ok(guide.mpMappings.length > 0, `${guide.id} 缺少 MP 映射`);
    assert.ok(guide.verification.length > 0, `${guide.id} 缺少验证步骤`);
    assert.ok(guide.safety.length > 0, `${guide.id} 缺少安全边界`);

    for (const doc of guide.officialDocs) {
      assert.match(doc.url, /^https?:\/\//, `${guide.id} 来源必须是可访问 HTTP(S) 链接`);
    }
    for (const field of guide.fields) {
      assert.ok(field.label && field.value, `${guide.id} 字段不完整`);
    }
    for (const step of guide.steps) {
      assert.ok(step.title && step.detail, `${guide.id} 步骤不完整`);
    }
  }
});

test('MoviePilot 引导包含五条联动链路的填写位置', () => {
  const mp = getMediaStackGuide('moviepilot');
  assert.ok(mp);
  const text = JSON.stringify(mp);
  for (const token of [
    'http://127.0.0.1:18080',
    'http://192.168.3.20:8096',
    'http://127.0.0.1:9117',
    'http://127.0.0.1:8191',
    'http://127.0.0.1:19040',
    'API Key',
    '硬链接',
  ]) {
    assert.ok(text.includes(token), `MoviePilot 引导缺少 ${token}`);
  }
});

test('SubFinderPro 明确标注无公开官方文档并保留项目来源', () => {
  const guide = getMediaStackGuide('subfinder-pro');
  assert.ok(guide);
  assert.match(guide.sourceNote ?? '', /未检索到.*官方文档/);
  assert.ok(guide.officialDocs.some((doc) => doc.url.includes('moviepilot-stack')));
  assert.ok(guide.fields.some((field) => field.label.includes('Assrt')));
  assert.ok(guide.fields.some((field) => field.label.includes('OpenSubtitles')));
});

test('引导数据不包含真实密钥、密码哈希或私钥块', () => {
  const text = JSON.stringify(getMediaStackGuides());
  assert.ok(!/BEGIN (?:RSA|OPENSSH|PRIVATE) KEY/.test(text));
  assert.ok(!/password_hash\s*[:=]\s*["'][^"']{8,}/i.test(text));
  assert.ok(!/sk-[A-Za-z0-9]{20,}/.test(text));
  assert.ok(!/-----BEGIN/.test(text));
});
