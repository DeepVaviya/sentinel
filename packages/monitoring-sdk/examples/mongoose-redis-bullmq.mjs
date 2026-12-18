/**
 * Opt-in adapters. Each call is idempotent (a second call is ignored) and records only timings,
 * operation names, collection/queue names and counts: no documents, query values, cache keys or job data.
 * This file is a reference: it assumes your app already creates these objects.
 */
import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import { Queue, Worker } from 'bullmq';
import {
  Sentinel,
  instrumentMongoose,
  instrumentIoredis,
  trackRedisConnection,
  monitorQueues,
  instrumentWorker,
  jobMetadata,
} from '@sentinel-ai/sdk';

const client = Sentinel.init({ serviceName: 'example-worker' });

// MongoDB via Mongoose: register BEFORE models are compiled.
instrumentMongoose(client, mongoose);

// Redis (ioredis): command durations, errors and connection state.
const redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379', { maxRetriesPerRequest: null });
instrumentIoredis(client, redis);
trackRedisConnection(client, redis);
// Cache hit/miss is an app decision, so record it where you read the cache:
const cached = await redis.get('example');
client.recordCacheLookup(cached !== null);

// BullMQ: queue depth snapshots + job durations/failures/retries.
const queue = new Queue('emails', { connection: redis });
monitorQueues(client, [queue]);
// Carry the correlation id into the job so the Request Journey can link it:
await queue.add('send', { to: 'user-id-only', _sentinel: jobMetadata() });
const worker = new Worker('emails', async () => {}, { connection: redis });
instrumentWorker(client, worker);
