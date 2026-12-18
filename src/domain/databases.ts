import { docker, execContainer } from '../adapters/t3.js';
import { AppError } from '../core/errors.js';
import { audit } from '../core/store.js';

export type DatabaseEngine = 'mysql' | 'mariadb' | 'postgres' | 'redis' | 'mongodb' | 'unknown';

export interface DatabaseInstance {
  id: string;
  name: string;
  image: string;
  engine: DatabaseEngine;
  version: string;
  state: string;
  status: string;
  running: boolean;
  ports: Array<{ host?: string | undefined; container: string; protocol: string }>;
  envKeys: string[];
  credentials: { user?: string | undefined; database?: string | undefined; hasPassword: boolean };
  labels: Record<string, string>;
  createdAt?: string | undefined;
}

export interface DatabaseQueryResult {
  engine: DatabaseEngine;
  exitCode: number;
  output: string;
  truncated: boolean;
  durationMs: number;
  write: boolean;
}

const ENGINE_PATTERNS: Array<{ engine: DatabaseEngine; pattern: RegExp; defaultPort: string }> = [
  { engine: 'mariadb', pattern: /(^|\/)mariadb(?::|$)/i, defaultPort: '3306/tcp' },
  { engine: 'mysql', pattern: /(^|\/)mysql(?::|$)/i, defaultPort: '3306/tcp' },
  { engine: 'postgres', pattern: /(^|\/)postgres(?::|$)/i, defaultPort: '5432/tcp' },
  { engine: 'redis', pattern: /(^|\/)redis(?::|$)/i, defaultPort: '6379/tcp' },
  { engine: 'mongodb', pattern: /(^|\/)(mongo|mongodb)(?::|$)/i, defaultPort: '27017/tcp' }
];

const SQL_WRITE_PATTERN = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|REPLACE|RENAME)\b/i;

const REDIS_WRITE_PATTERN = /(?:^|[\s;])(?:CONFIG\s+SET|XGROUP\s+(?:CREATE|DESTROY|SETID)|FUNCTION\s+(?:LOAD|DELETE|FLUSH|RESTORE)|SET|DEL|UNLINK|HSET|HSETNX|HMSET|HDEL|LPUSH|LPUSHX|RPUSH|RPUSHX|LINSERT|LREM|LSET|LTRIM|SADD|SREM|SMOVE|SPOP|ZADD|ZINCRBY|ZREM|ZREMRANGEBYRANK|ZREMRANGEBYSCORE|ZUNIONSTORE|ZINTERSTORE|PFADD|PFMERGE|XADD|XDEL|XTRIM|XACK|XCLAIM|XAUTOCLAIM|COPY|MOVE|RENAME|RENAMENX|RESTORE|MIGRATE|FLUSHDB|FLUSHALL|SAVE|BGSAVE|BGREWRITEAOF|SHUTDOWN|EVAL|EVALSHA|SCRIPT\s+LOAD|SCRIPT\s+FLUSH|SCRIPT\s+KILL|PUBLISH)(?=\s|$)/i;

const MONGO_WRITE_PATTERN = /\b(insertOne|insertMany|updateOne|updateMany|replaceOne|deleteOne|deleteMany|findOneAndUpdate|findOneAndReplace|findOneAndDelete|findAndModify|bulkWrite|dropDatabase|dropCollection|createCollection|createIndex|dropIndex|renameCollection|copyDatabase|cloneDatabase|createUser|dropUser|updateUser|grantRolesToUser|revokeRolesFromUser|save|remove)\b/i;

export function detectDatabaseWrite(engine: DatabaseEngine, query: string): boolean {
  const normalized = query.trim();
  if (!normalized) return false;
  if (engine === 'redis') return REDIS_WRITE_PATTERN.test(normalized);
  if (engine === 'mongodb') return MONGO_WRITE_PATTERN.test(normalized);
  return SQL_WRITE_PATTERN.test(normalized);
}

function classifyImage(image: string): { engine: DatabaseEngine; version: string } {
  const match = ENGINE_PATTERNS.find((item) => item.pattern.test(image));
  if (!match) return { engine: 'unknown', version: image.includes(':') ? image.split(':').pop()! : 'latest' };
  const tag = image.split(':').pop() ?? 'latest';
  return { engine: match.engine, version: tag };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item)) : [];
}

function portList(inspect: Record<string, unknown>, listPorts: unknown): DatabaseInstance['ports'] {
  const result: DatabaseInstance['ports'] = [];
  const network = asRecord(inspect.NetworkSettings);
  const ports = asRecord(network.Ports);
  for (const [containerPort, bindings] of Object.entries(ports)) {
    const first = Array.isArray(bindings) ? asRecord(bindings[0]) : {};
    result.push({ container: containerPort, host: first.HostIp ? `${String(first.HostIp)}:${String(first.HostPort ?? '')}` : String(first.HostPort ?? ''), protocol: containerPort.endsWith('/udp') ? 'udp' : 'tcp' });
  }
  if (result.length) return result;
  if (Array.isArray(listPorts)) {
    for (const item of listPorts) {
      const port = asRecord(item);
      result.push({ container: `${String(port.PrivatePort ?? '')}/${String(port.Type ?? 'tcp')}`, host: port.PublicPort ? String(port.PublicPort) : undefined, protocol: String(port.Type ?? 'tcp') });
    }
  }
  return result;
}

function envMap(inspect: Record<string, unknown>): Map<string, string> {
  const config = asRecord(inspect.Config);
  const map = new Map<string, string>();
  for (const item of stringArray(config.Env)) {
    const idx = item.indexOf('=');
    if (idx > 0) map.set(item.slice(0, idx), item.slice(idx + 1));
  }
  return map;
}

function credentials(engine: DatabaseEngine, env: Map<string, string>): DatabaseInstance['credentials'] {
  if (engine === 'mysql' || engine === 'mariadb') {
    return { user: env.get('MYSQL_USER') ?? 'root', database: env.get('MYSQL_DATABASE'), hasPassword: Boolean(env.get('MYSQL_ROOT_PASSWORD') || env.get('MYSQL_PASSWORD')) };
  }
  if (engine === 'postgres') {
    return { user: env.get('POSTGRES_USER') ?? 'postgres', database: env.get('POSTGRES_DB'), hasPassword: Boolean(env.get('POSTGRES_PASSWORD')) };
  }
  if (engine === 'redis') return { hasPassword: Boolean(env.get('REDIS_PASSWORD')) };
  if (engine === 'mongodb') {
    return { user: env.get('MONGO_INITDB_ROOT_USERNAME'), database: env.get('MONGO_INITDB_DATABASE'), hasPassword: Boolean(env.get('MONGO_INITDB_ROOT_PASSWORD')) };
  }
  return { hasPassword: false };
}

export async function listDatabaseInstances(): Promise<DatabaseInstance[]> {
  const containers = await docker.containers();
  const candidates = containers.filter((container) => classifyImage(String(container.Image ?? '')).engine !== 'unknown');
  const instances = await Promise.all(candidates.map(async (container) => {
    const id = String(container.Id ?? container.ID ?? '');
    if (!id) return null;
    try {
      const inspect = await docker.inspect(id);
      const image = String(container.Image ?? asRecord(inspect.Config).Image ?? 'unknown');
      const classified = classifyImage(image);
      const env = envMap(inspect);
      const config = asRecord(inspect.Config);
      const labels = asRecord(config.Labels) as Record<string, string>;
      const state = asRecord(inspect.State);
      const containerName = Array.isArray(container.Names) ? String(container.Names[0] ?? '') : '';
      const name = String(containerName || inspect.Name || id).replace(/^\//, '');
      const instance: DatabaseInstance = {
        id,
        name,
        image,
        engine: classified.engine,
        version: classified.version,
        state: String(state.Status ?? container.State ?? 'unknown'),
        status: String(container.Status ?? state.Status ?? ''),
        running: String(state.Status ?? container.State ?? '') === 'running',
        ports: portList(inspect, container.Ports),
        envKeys: Array.from(env.keys()).filter((key) => /PASSWORD|USER|DATABASE|ROOT|REDIS|MONGO/i.test(key)),
        credentials: credentials(classified.engine, env),
        labels,
        createdAt: String(inspect.Created ?? container.Created ?? '') || undefined
      };
      return instance;
    } catch {
      return null;
    }
  }));
  return instances.filter((item): item is DatabaseInstance => item !== null).sort((a, b) => a.name.localeCompare(b.name));
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function validateContainerId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(id)) throw new AppError('FNBOX_BAD_REQUEST', '容器 ID 不合法', '从数据库实例列表选择容器');
  return id;
}

async function inspectDatabase(id: string): Promise<{ inspect: Record<string, unknown>; instance: DatabaseInstance }> {
  const containers = await docker.containers();
  const listRow = containers.find((item) => String(item.Id ?? item.ID ?? '') === id);
  const inspect = await docker.inspect(id);
  const image = String(listRow?.Image ?? asRecord(inspect.Config).Image ?? 'unknown');
  const engine = classifyImage(image).engine;
  if (engine === 'unknown') throw new AppError('FNBOX_BAD_REQUEST', '该容器不是受支持的数据库实例', '当前支持 MySQL、MariaDB、PostgreSQL、Redis、MongoDB');
  const env = envMap(inspect);
  const config = asRecord(inspect.Config);
  const state = asRecord(inspect.State);
  const listName = Array.isArray(listRow?.Names) ? String(listRow.Names[0] ?? '') : '';
  const instance: DatabaseInstance = {
    id,
    name: String(listName || inspect.Name || id).replace(/^\//, ''),
    image,
    engine,
    version: classifyImage(image).version,
    state: String(state.Status ?? listRow?.State ?? 'unknown'),
    status: String(listRow?.Status ?? ''),
    running: String(state.Status ?? listRow?.State ?? '') === 'running',
    ports: portList(inspect, listRow?.Ports),
    envKeys: Array.from(env.keys()),
    credentials: credentials(engine, env),
    labels: asRecord(config.Labels) as Record<string, string>,
    createdAt: String(inspect.Created ?? '') || undefined
  };
  return { inspect, instance };
}

export function buildDatabaseCommand(instance: DatabaseInstance, query: string, database?: string): { cmd: string[]; write: boolean } {
  const write = detectDatabaseWrite(instance.engine, query);
  const db = database?.trim() || instance.credentials.database || '';
  if (instance.engine === 'mysql' || instance.engine === 'mariadb') {
    const target = db ? ` ${shellQuote(db)}` : '';
    const script = `mysql -uroot -p"$MYSQL_ROOT_PASSWORD" --batch --raw --table${target} -e ${shellQuote(query)}`;
    return { cmd: ['/bin/sh', '-c', script], write };
  }
  if (instance.engine === 'postgres') {
    const target = db ? shellQuote(db) : '"$POSTGRES_DB"';
    const script = `PGPASSWORD="$POSTGRES_PASSWORD" psql -U "$POSTGRES_USER" -d ${target} -P pager=off -At -c ${shellQuote(query)}`;
    return { cmd: ['/bin/sh', '-c', script], write };
  }
  if (instance.engine === 'redis') {
    const script = 'redis-cli ${REDIS_PASSWORD:+-a "$REDIS_PASSWORD"} --no-auth-warning "$1"';
    return { cmd: ['/bin/sh', '-c', script, 'fnbox-db', query], write };
  }
  if (instance.engine === 'mongodb') {
    const script = 'mongosh -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --quiet --eval "$1"';
    return { cmd: ['/bin/sh', '-c', script, 'fnbox-db', query], write };
  }
  throw new AppError('FNBOX_BAD_REQUEST', '不支持的数据库引擎', '请使用 MySQL、MariaDB、PostgreSQL、Redis 或 MongoDB');
}

export async function executeDatabaseQuery(id: string, input: unknown, actor: string): Promise<DatabaseQueryResult> {
  const containerId = validateContainerId(id);
  const record = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const query = String(record.query ?? '').trim();
  if (!query) throw new AppError('FNBOX_BAD_REQUEST', '查询内容不能为空', '输入 SQL、Redis 命令或 MongoDB JS');
  if (query.length > 8000) throw new AppError('FNBOX_BAD_REQUEST', '查询过长', '单次最多 8000 字符');
  const { instance } = await inspectDatabase(containerId);
  if (!instance.running) throw new AppError('FNBOX_CONFLICT', '数据库容器未运行', '先启动该数据库容器');
  const { cmd, write } = buildDatabaseCommand(instance, query, String(record.database ?? ''));
  if (write && record.confirm !== 'APPLY') {
    throw new AppError('FNBOX_PRECONDITION', '写操作需要二次确认', '确认 SQL/命令会修改数据后传入 confirm=APPLY');
  }
  const timeoutSeconds = Math.min(60, Math.max(1, Number(record.timeout ?? 30) || 30));
  const databaseName = String(record.database ?? instance.credentials.database ?? '');
  const started = Date.now();
  let result: { exitCode: number; output: string };
  try {
    result = await execContainer(containerId, cmd, timeoutSeconds * 1000);
  } catch (error) {
    const durationMs = Date.now() - started;
    audit(actor, 'database.query', containerId, {
      engine: instance.engine,
      write,
      database: databaseName,
      durationMs,
      queryLength: query.length,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  const durationMs = Date.now() - started;
  const maxOutput = 256 * 1024;
  const truncated = result.output.length > maxOutput;
  const output = truncated ? result.output.slice(-maxOutput) : result.output;
  const ok = result.exitCode === 0;
  audit(actor, 'database.query', containerId, {
    engine: instance.engine,
    write,
    database: databaseName,
    exitCode: result.exitCode,
    durationMs,
    queryLength: query.length,
    ok,
  });
  if (!ok) {
    throw new AppError('FNBOX_EXEC_FAILED', `数据库命令退出码 ${result.exitCode}`, output.slice(-1200) || '检查数据库凭据、语法与容器日志');
  }
  return { engine: instance.engine, exitCode: result.exitCode, output, truncated, durationMs, write };
}
