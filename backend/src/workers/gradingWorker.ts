import { Worker } from 'bullmq';
import { GRADING_QUEUE_NAME, GradingJobPayload } from '../queue/gradingQueue';
import { createRedisConnection } from '../queue/redis';
import { processSubmissionGrading } from '../services/submissionGradingService';

let workerInstance: Worker<GradingJobPayload> | null = null;

export function startGradingWorker() {
  if (workerInstance) {
    return workerInstance;
  }

  const connection = createRedisConnection();
  const concurrency = Number(process.env.GRADING_WORKER_CONCURRENCY || 1);

  workerInstance = new Worker<GradingJobPayload>(
    GRADING_QUEUE_NAME,
    async (job) => {
      return processSubmissionGrading(job.data, async (progress) => {
        await job.updateProgress(progress);
      });
    },
    {
      connection,
      concurrency,
    }
  );

  workerInstance.on('completed', (job) => {
    console.log(`[BullMQ] grading job completed: ${job.id}`);
  });

  workerInstance.on('failed', (job, err) => {
    console.error(`[BullMQ] grading job failed: ${job?.id}`, err?.message || err);
  });

  workerInstance.on('error', (err) => {
    console.error('[BullMQ] worker error:', err?.message || err);
  });

  return workerInstance;
}

if (require.main === module) {
  startGradingWorker();
  console.log('[BullMQ] grading worker started.');
}
