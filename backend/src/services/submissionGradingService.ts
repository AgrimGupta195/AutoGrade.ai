import { User } from '../database/models/userModel';
import { getClassroomClient, downloadFromGoogleDriveUploadToGCSAndExtractText } from './GoogleClassroomService';
import { extractTextFromFilesOrUrl } from '../utils/extractText';
import courseWorkModel from '../database/models/courseWorkModel';
import resultModel from '../database/models/resultModel';
import { gradeResult } from '../gradingWorker/grading';
import { getRelevantTextByParentId, getStoredTextById, isVectorStoreEnabled, storeText, storeTextChunks } from '../gradingWorker/vectors';
import { GradingJobPayload } from '../queue/gradingQueue';

export type GradingJobResult = {
  courseId: string;
  courseWorkId: string;
  teacherAnswerSource: string | null;
  vectorWarning: string | null;
  gradedSubmissions: number;
  gradedAttachments: number;
  failedAttachments: number;
};

export async function processSubmissionGrading(
  payload: GradingJobPayload,
  onProgress?: (progress: { total: number; processed: number; failed: number }) => Promise<void> | void
): Promise<GradingJobResult> {
  const user = payload.user as unknown as User;
  const { courseId, courseWorkId, driveId, maxScore, rubricContext, strictness, referenceFile } = payload;

  const classroom = getClassroomClient(user);
  let vectorWarning: string | null = null;
  const vectorEnabled = isVectorStoreEnabled();

  if (!vectorEnabled) {
    vectorWarning = 'Vector store is disabled via ENABLE_VECTOR_STORE=false. Grading will use rubric/question context without Pinecone retrieval.';
  }

  if (referenceFile) {
    const referenceMaterialText = await extractTextFromFilesOrUrl({
      files: {
        path: referenceFile.path,
        originalname: referenceFile.originalname,
        filename: referenceFile.filename,
      },
      cleanupLocalFiles: true,
    });

    if (referenceMaterialText.trim() && vectorEnabled) {
      try {
        await storeText(`${courseWorkId}_reference`, referenceMaterialText);
        await storeTextChunks(`${courseWorkId}_reference`, referenceMaterialText);
      } catch (vectorError) {
        vectorWarning =
          vectorError instanceof Error
            ? `Reference vector storage skipped: ${vectorError.message}`
            : 'Reference vector storage skipped due to embedding error.';
      }
    }
  }

  let course = await courseWorkModel.findOne({ courseId, courseWorkId });
  if (!course) {
    if (!maxScore || !strictness || !rubricContext) {
      throw new Error('First-time setup requires maxScore, strictness, and rubricContext.');
    }

    course = await courseWorkModel.create({
      courseId,
      courseWorkId,
      googleId: user.googleId,
      maxScore,
      strictness,
      rubricContext,
    });
  }

  const teacherAnswer = vectorEnabled
    ? await getStoredTextById(`${courseWorkId}_reference`)
    : null;

  const questionPaperText = driveId
    ? (await downloadFromGoogleDriveUploadToGCSAndExtractText(user, driveId)).text
    : '';

  const queryParams: any = {
    courseId,
    courseWorkId,
    pageSize: 50,
  };

  const studentSubmissions: any[] = [];
  let pageToken: string | undefined;

  do {
    queryParams.pageToken = pageToken;
    const response = await classroom.courses.courseWork.studentSubmissions.list(queryParams as any);
    studentSubmissions.push(...((response as any).data.studentSubmissions || []));
    pageToken = (response as any).data.nextPageToken || undefined;
  } while (pageToken);

  let total = 0;
  for (const submission of studentSubmissions) {
    const attachments = submission?.assignmentSubmission?.attachments || [];
    total += attachments.filter((a: any) => !!a?.driveFile?.id).length;
  }

  let processed = 0;
  let failed = 0;
  if (onProgress) {
    await onProgress({ total, processed, failed });
  }

  for (const submission of studentSubmissions) {
    const attachments = submission?.assignmentSubmission?.attachments || [];

    for (const attachment of attachments) {
      const driveFileId = attachment?.driveFile?.id;
      if (!driveFileId) {
        continue;
      }

      try {
        const studentAnswerFile = await downloadFromGoogleDriveUploadToGCSAndExtractText(user, driveFileId);
        const submissionStudentId = submission.studentId || submission.userId;
        if (!submissionStudentId) {
          throw new Error('Missing student identifier on submission (expected studentId or userId).');
        }

        let relevantTeacherAnswer = '';
        if (vectorEnabled) {
          try {
            relevantTeacherAnswer = await getRelevantTextByParentId(
              `${courseWorkId}_reference`,
              studentAnswerFile.text,
              3
            );
          } catch (vectorError) {
            vectorWarning =
              vectorError instanceof Error
                ? `Relevant chunk retrieval skipped: ${vectorError.message}`
                : 'Relevant chunk retrieval skipped due to embedding error.';
          }
        }

        const grade = await gradeResult({
          maxScore: Number(course.maxScore),
          strictness: course.strictness,
          rubricContext: course.rubricContext,
          questionPaper: questionPaperText,
          teacherAnswer: relevantTeacherAnswer || teacherAnswer || '',
          studentAnswer: studentAnswerFile.text,
          feedback: '',
        });

        // Fetch student profile from Google Classroom
        let studentName = 'Unknown';
        let studentEmail = 'Unknown';
        try {
          const studentProfile = await classroom.userProfiles.get({
            userId: submissionStudentId,
          });
          studentName = studentProfile.data.name?.fullName || 'Unknown';
          studentEmail = studentProfile.data.emailAddress || 'Unknown';
        } catch (profileError) {
          console.warn(`Failed to fetch profile for student ${submissionStudentId}:`, profileError);
        }

        const existing = await resultModel.findOne({
          studentId: submissionStudentId,
          courseWorkId,
        });

        if (existing) {
          await resultModel.updateOne(
            { studentId: submissionStudentId, courseWorkId },
            {
              $set: {
                grade: grade.grade,
                remark: grade.remark,
                score: grade.score,
                feedback: grade.feedback,
                studentName,
                studentEmail,
                status: 'completed',
              },
            }
          );
        } else {
          await resultModel.create({
            studentId: submissionStudentId,
            courseWorkId,
            grade: grade.grade,
            remark: grade.remark,
            score: grade.score,
            feedback: grade.feedback,
            studentName,
            studentEmail,
            status: 'completed',
          });
        }
      } catch (error) {
        failed += 1;
      } finally {
        processed += 1;
        if (onProgress) {
          await onProgress({ total, processed, failed });
        }
      }
    }
  }

  return {
    courseId,
    courseWorkId,
    teacherAnswerSource: teacherAnswer ? `${courseWorkId}_reference` : null,
    vectorWarning,
    gradedSubmissions: studentSubmissions.length,
    gradedAttachments: processed,
    failedAttachments: failed,
  };
}
