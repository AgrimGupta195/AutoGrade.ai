import { Request, Response, Router } from 'express';
import requireJwt from '../middlewares/requireJwt';
import { getClassroomClient, GoogleAuthError, downloadFromGoogleDriveUploadToGCSAndExtractText } from '../services/GoogleClassroomService';
import { User } from '../database/models/userModel';
import { upload } from '../utils/multer';
import { extractTextFromFilesOrUrl } from '../utils/extractText';
import courseWorkModel from '../database/models/courseWorkModel';
import { gradeResult } from '../gradingWorker/grading';
import resultModel from '../database/models/resultModel';

const router = Router();
router.get('/courses', requireJwt, async (req: Request, res: Response) => {
  try {
    const user = req.user as User;
    const classroom = getClassroomClient(user);
    const pageSize = req.query.pageSize ? Number(req.query.pageSize) : 50;
    const courses: any[] = [];
    let pageToken: string | undefined;

    do {
      const response = await classroom.courses.list({
        pageSize,
        pageToken,
        courseStates: ['ACTIVE'],
      });

      courses.push(...(response.data.courses || []));
      pageToken = response.data.nextPageToken || undefined;
    } while (pageToken);

    return res.status(200).json({
      courses,
    });
  } catch (error) {
    if (error instanceof GoogleAuthError) {
      return res.status(error.code).json({
        message: error.message,
      });
    }
    return res.status(500).json({
      message: 'Failed to fetch Google Classroom courses.',
      error,
    });
  }
});
// router.get('/announcements/:googleCourseId', requireJwt, async (req: Request, res: Response) => {
//   try {
//     const user = req.user as User;
//     const googleCourseId = Array.isArray(req.params.googleCourseId)
//       ? req.params.googleCourseId[0]
//       : req.params.googleCourseId;

//     const classroom = getClassroomClient(user);
//     const queryParams: any = {
//       courseId: googleCourseId,
//       pageSize: 50,
//     };
//     if (req.query.pageToken) {
//       queryParams.pageToken = req.query.pageToken;
//     }

//     const response = await classroom.courses.announcements.list(queryParams as any);

//     const announcements = (response as any).data.announcements || [];

//     return res.status(200).json({
//       announcements,
//       nextPageToken: (response as any).data.nextPageToken || null,
//     });
//   } catch (error) {
//     if (error instanceof GoogleAuthError) {
//       return res.status(error.code).json({
//         message: error.message,
//       });
//     }
//     return res.status(500).json({
//       message: 'Failed to fetch Google Classroom announcements.',
//       error,
//     });
//   }
// });
router.get('/coursework/:courseId',requireJwt, async (req: Request, res: Response) => {
  try {
    const user = req.user as User;
    const courseId = req.params.courseId;
    const classroom = getClassroomClient(user);
    const pageSize = req.query.pageSize ? Number(req.query.pageSize) : 50;
    const courseWorkStatesQuery = req.query.courseWorkStates;
    const courseWorkStates = Array.isArray(courseWorkStatesQuery)
      ? courseWorkStatesQuery
      : typeof courseWorkStatesQuery === 'string'
      ? courseWorkStatesQuery.split(',').map((s) => s.trim()).filter(Boolean)
      : undefined;

    const queryParams: any = {
      courseId,
      pageSize,
    };

    if (req.query.orderBy) {
      queryParams.orderBy = req.query.orderBy;
    }
    if (courseWorkStates && courseWorkStates.length > 0) {
      queryParams.courseWorkStates = courseWorkStates;
    }
    if (req.query.previewVersion) {
      queryParams.previewVersion = req.query.previewVersion;
    }

    const courseWork: any[] = [];
    let pageToken: string | undefined;

    do {
      queryParams.pageToken = pageToken;
      const response = await classroom.courses.courseWork.list(queryParams as any);
      courseWork.push(...((response as any).data.courseWork || []));
      pageToken = (response as any).data.nextPageToken || undefined;
    } while (pageToken);

    return res.status(200).json({
      courseWork,
    });
  } catch (error) {
    if (error instanceof GoogleAuthError) {
      return res.status(error.code).json({
        message: error.message,
      });
    }
    return res.status(500).json({
      message: 'Failed to fetch Google Classroom course work.',
      error,
    });
  }
});

router.post('/coursework/:courseId/:courseWorkId/submissions', requireJwt, upload, async (req: Request, res: Response) => {
  try {
    const user = req.user as User;
    const { driveId, rubricContext, strictness, maxScore } = req.body as {
      driveId?: string;
      rubricContext?: string;
      strictness?: 'Easy' | 'Medium' | 'Hard';
      maxScore?: number;
    };
    const courseId = req.params.courseId;
    const courseWorkId = req.params.courseWorkId;
    const classroom = getClassroomClient(user);
    let referenceMaterialText = '';

    if (req.file) {
      referenceMaterialText = await extractTextFromFilesOrUrl({
        files: {
          path: req.file.path,
          originalname: req.file.originalname,
          filename: req.file.filename,
        },
        cleanupLocalFiles: true,
      });
    }

    let course = await courseWorkModel.findOne({ courseId, courseWorkId });
    if (!course) {
      if (!maxScore || !strictness || !rubricContext) {
        return res.status(400).json({
          message: 'First-time setup requires maxScore, strictness, and rubricContext.',
        });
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

    const teacherAnswer = referenceMaterialText.trim();

    const questionPaperText = driveId
      ? (await downloadFromGoogleDriveUploadToGCSAndExtractText(user, driveId)).text
      : '';

    const pageSize = req.query.pageSize ? Number(req.query.pageSize) : 50;
    const statesQuery = req.query.states;
    const states = Array.isArray(statesQuery)
      ? statesQuery
      : typeof statesQuery === 'string'
      ? statesQuery.split(',').map((s) => s.trim()).filter(Boolean)
      : undefined;

    const queryParams: any = {
      courseId,
      courseWorkId,
      pageSize,
    };

    if (states && states.length > 0) {
      queryParams.states = states;
    }
    if (req.query.late !== undefined) {
      queryParams.late = req.query.late;
    }
    if (req.query.previewVersion) {
      queryParams.previewVersion = req.query.previewVersion;
    }

    const studentSubmissions: any[] = [];
    let pageToken: string | undefined;

    do {
      queryParams.pageToken = pageToken;
      const response = await classroom.courses.courseWork.studentSubmissions.list(queryParams as any);
      studentSubmissions.push(...((response as any).data.studentSubmissions || []));
      pageToken = (response as any).data.nextPageToken || undefined;
    } while (pageToken);

    const gradedSubmissions: any[] = [];

    for (const submission of studentSubmissions) {
      const attachments = submission?.assignmentSubmission?.attachments || [];
      const gradedAttachments: any[] = [];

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

          const grade = await gradeResult({
            maxScore: Number(course.maxScore),
            strictness: course.strictness,
            rubricContext: course.rubricContext,
            questionPaper: questionPaperText,
            teacherAnswer,
            studentAnswer: studentAnswerFile.text,
            feedback: '',
          });
          const studentSubmission = await resultModel.findOne({
            studentId: submissionStudentId,
            courseWorkId,
          })
          if (studentSubmission) {
            await resultModel.updateOne({
              studentId: submissionStudentId,
              courseWorkId,
            }, {
              $set: {
                grade: grade.grade,
                remark: grade.remark,
                score: grade.score,
                feedback: grade.feedback,
              }
            })
          } else {
            await resultModel.create({
              studentId: submissionStudentId,
              courseWorkId,
              grade: grade.grade,
              remark: grade.remark,
              score: grade.score,
              feedback: grade.feedback,
            })
          }


          gradedAttachments.push({
            driveFileId,
            uploadedUrl: studentAnswerFile.uploadedUrl,
            fileName: studentAnswerFile.fileName,
            grade,
          });
        } catch (attachmentError) {
          gradedAttachments.push({
            driveFileId,
            error: attachmentError instanceof Error ? attachmentError.message : 'Failed to process attachment',
          });
        }
      }

      gradedSubmissions.push({
        ...submission,
        gradedAttachments,
      });
    }

    return res.status(200).json({
      courseId,
      courseWorkId,
      teacherAnswerSource: teacherAnswer ? 'request.referenceFile' : null,
      studentSubmissions: gradedSubmissions,
    });
  } catch (error) {
    if (error instanceof GoogleAuthError) {
      return res.status(error.code).json({
        message: error.message,
      });
    }

    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    console.error('Submissions grading route failed:', error);

    return res.status(500).json({
      message: 'Failed to fetch and grade Google Classroom student submissions.',
      error: errorMessage,
    });
  }
});

export default router;