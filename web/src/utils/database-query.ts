import type { DatabaseEngine } from '../api/databases';

// 仅用于前端执行前提示；最终写操作判定、确认词和审计以服务端 detectDatabaseWrite 为准。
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

export function databaseWriteWarning(engine: DatabaseEngine): string {
  if (engine === 'redis') return '检测到 Redis 变更命令，执行前需二次确认；服务端会再次校验并写入审计。';
  if (engine === 'mongodb') return '检测到 MongoDB 写方法，执行前需二次确认；服务端会再次校验并写入审计。';
  return '检测到 SQL 写操作，执行前需二次确认；服务端会再次校验并写入审计。';
}
