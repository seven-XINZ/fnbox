import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const storeSource = path.resolve(__dirname, '../../web/src/stores/ui.ts');
const bundled = await build({
  stdin: {
    contents: `export * from ${JSON.stringify(storeSource)}; export { createPinia, setActivePinia } from 'pinia';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
});
const storeUrl = `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`;
const { useUiStore, createPinia, setActivePinia } = await import(storeUrl);

test('P2-13b 全局确认框强制确认词并在成功后关闭', async () => {
  setActivePinia(createPinia());
  const ui = useUiStore();
  const confirmed = ui.confirmAction({
    title: '确认清理镜像',
    impact: ['镜像层不可恢复', '依赖容器可能无法启动'],
    requireConfirmWord: true,
    confirmWord: 'APPLY',
    confirmWordLabel: '确认词',
  });

  assert.equal(ui.confirm.open, true);
  assert.deepEqual(ui.confirm.impact, ['镜像层不可恢复', '依赖容器可能无法启动']);
  assert.equal(ui.confirm.busy, false);

  ui.setConfirmWordInput('NO');
  await ui.submitConfirm();
  assert.equal(ui.confirm.open, true);
  assert.equal(ui.confirm.busy, false);
  assert.match(ui.confirm.error, /APPLY/);

  ui.setConfirmWordInput(' APPLY ');
  await ui.submitConfirm();
  assert.equal(ui.confirm.open, false);
  assert.equal(ui.confirm.wordInput, '');
  assert.equal(await confirmed, true);
});

test('P2-13b 异步确认执行期间禁止取消，失败后保留弹窗', async () => {
  setActivePinia(createPinia());
  const ui = useUiStore();

  let resolveAction;
  const action = new Promise((resolve) => {
    resolveAction = resolve;
  });
  const confirmed = ui.confirmAction({
    title: '执行危险操作',
    onConfirm: () => action,
  });

  const submitPromise = ui.submitConfirm();
  assert.equal(ui.confirm.busy, true);
  ui.resolveConfirm(false);
  assert.equal(ui.confirm.open, true, '执行中不得通过取消关闭确认框');

  resolveAction();
  await submitPromise;
  assert.equal(ui.confirm.open, false);
  assert.equal(await confirmed, true);

  const failed = ui.confirmAction({
    title: '失败操作',
    onConfirm: async () => {
      throw new Error('写入失败');
    },
  });
  await ui.submitConfirm();
  assert.equal(ui.confirm.open, true);
  assert.equal(ui.confirm.busy, false);
  assert.equal(ui.confirm.error, '写入失败');

  ui.resolveConfirm(false);
  assert.equal(await failed, false);
});
