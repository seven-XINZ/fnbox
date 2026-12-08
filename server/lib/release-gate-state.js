import fs from 'node:fs';
import path from 'node:path';

/** 发布闸门只读读取：运行时不依赖 docs 绝对路径，缺失/损坏/过期都返回明确状态。 */
export function readReleaseGate(root, version = '') {
  const candidates = ['release/release-gate-latest.json', 'docs/release-gate-latest.json'];
  let lastError = '';
  for (const rel of candidates) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) continue;
    try {
      const gate = JSON.parse(fs.readFileSync(file, 'utf8'));
      const stale = !!(version && gate.version && gate.version !== version);
      return {
        status: stale ? 'stale' : 'ok',
        pass: !!gate.pass,
        file: rel,
        gate,
        stale,
        warnings: stale ? [`RELEASE_GATE_VERSION_MISMATCH:${gate.version}!=${version}`] : [],
      };
    } catch (e) {
      lastError = e.message;
      return { status: 'invalid', pass: false, file: rel, gate: null, stale: false, error: e.message, warnings: ['RELEASE_GATE_INVALID'] };
    }
  }
  return {
    status: 'missing', pass: false, file: null, gate: null, stale: false, error: lastError || '',
    files: candidates, warnings: ['RELEASE_GATE_MISSING'],
  };
}

export function gateSummary(state) {
  if (!state || !state.gate) return { state: state?.status || 'missing', pass: false, version: '', at: '', warnings: state?.warnings || [] };
  return {
    state: state.status,
    pass: !!state.gate.pass,
    version: state.gate.version || '',
    at: state.gate.at || '',
    file: state.file || '',
    procedureHash: state.gate.procedureHash || '',
    warnings: state.warnings || [],
  };
}
