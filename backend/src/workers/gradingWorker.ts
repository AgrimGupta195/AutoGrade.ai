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
      const requestId = job.data?.debug?.requestId || 'unknown-request';
      console.log('[BullMQ] grading job started', {
        jobId: job.id,
        requestId,
        courseId: job.data.courseId,
        courseWorkId: job.data.courseWorkId,
      });

      return processSubmissionGrading(job.data, async (progress) => {
        await job.updateProgress(progress);
      }, async (message, meta) => {
        const logLine = `[${requestId}] ${message}${meta ? ` ${JSON.stringify(meta)}` : ''}`;
        await job.log(logLine);
        console.log('[BullMQ][debug]', {
          jobId: job.id,
          requestId,
          message,
          meta: meta || null,
        });
      });
    },
    {
      connection,
      concurrency,
    }
  );

  workerInstance.on('active', (job) => {
    console.log('[BullMQ] grading job active', {
      jobId: job?.id,
      requestId: job?.data?.debug?.requestId || null,
      attemptsMade: job?.attemptsMade,
    });
  });

  workerInstance.on('progress', (job, progress) => {
    console.log('[BullMQ] grading job progress', {
      jobId: job?.id,
      requestId: job?.data?.debug?.requestId || null,
      progress,
    });
  });

  workerInstance.on('completed', (job) => {
    console.log('[BullMQ] grading job completed', {
      jobId: job.id,
      requestId: job.data?.debug?.requestId || null,
      returnValue: job.returnvalue || null,
    });
  });

  workerInstance.on('failed', (job, err) => {
    console.error('[BullMQ] grading job failed', {
      jobId: job?.id,
      requestId: job?.data?.debug?.requestId || null,
      attemptsMade: job?.attemptsMade,
      error: err?.message || err,
    });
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
