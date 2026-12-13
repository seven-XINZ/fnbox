export interface DockerVolumeContainerUsage {
  name: string;
  state: string;
  destination: string;
  readOnly: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/**
 * Docker 的 /volumes 接口不返回卷被哪些容器挂载。
 * 这里使用 /containers/json?all=1 的 Mounts 建立卷名到容器的反向索引。
 */
export function attachVolumeContainers(volumeResponse: unknown, containers: unknown): Record<string, unknown> {
  const volumeRecord = asRecord(volumeResponse);
  const volumeList = Array.isArray(volumeRecord.Volumes) ? volumeRecord.Volumes : [];
  const containerList = Array.isArray(containers) ? containers : [];
  const usage = new Map<string, DockerVolumeContainerUsage[]>();

  for (const container of containerList) {
    const c = asRecord(container);
    const rawName = Array.isArray(c.Names) ? String(c.Names[0] ?? '') : String(c.Name ?? '');
    const name = rawName.replace(/^\//, '');
    const state = String(c.State ?? '');
    const mounts = Array.isArray(c.Mounts) ? c.Mounts : [];

    for (const mount of mounts) {
      const m = asRecord(mount);
      if (m.Type !== 'volume' || !m.Name) continue;
      const volumeName = String(m.Name);
      const items = usage.get(volumeName) ?? [];
      items.push({
        name,
        state,
        destination: String(m.Destination ?? ''),
        readOnly: m.RW === false
      });
      usage.set(volumeName, items);
    }
  }

  const volumes = volumeList.map((item) => {
    const volume = asRecord(item);
    const name = String(volume.Name ?? '');
    return {
      ...volume,
      containers: usage.get(name) ?? []
    };
  });

  return { ...volumeRecord, Volumes: volumes };
}
