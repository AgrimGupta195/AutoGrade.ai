import { Request, Response, Router } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import requireJwt from '../middlewares/requireJwt';
import type { User } from '../database/models/userModel';
import {
  GoogleAuthError,
  downloadFromGoogleDrive,
  downloadFromGoogleDriveUploadToGCSAndExtractText,
} from '../services/GoogleClassroomService';

const router = Router();

// Temporary test-only endpoint for verifying Drive file downloads with the logged-in user.
router.get('/download/:fileId', requireJwt, async (req: Request, res: Response) => {
  try {
    const user = req.user as User;
    const fileId = typeof req.params.fileId === 'string' ? req.params.fileId.trim() : '';

    if (!fileId) {
      return res.status(400).json({ message: 'fileId is required' });
    }

    const buffer = await downloadFromGoogleDrive(user, fileId);
    const safeName = `${fileId}.bin`;
    const localPath = path.join(os.tmpdir(), safeName);

    await fs.promises.writeFile(localPath, buffer);

    return res.status(200).json({
      message: 'Drive file downloaded to local temp storage successfully.',
      fileId,
      bufferLength: buffer.length,
      localPath,
      previewHex: buffer.subarray(0, Math.min(buffer.length, 32)).toString('hex'),
    });
  } catch (error) {
    if (error instanceof GoogleAuthError) {
      return res.status(error.code).json({ message: error.message });
    }

    return res.status(500).json({
      message: 'Failed to download Google Drive file.',
      error,
    });
  }
});

// Temporary test-only endpoint for end-to-end Drive -> GCS -> OCR flow.
router.get('/process/:fileId', requireJwt, async (req: Request, res: Response) => {
  try {
    const user = req.user as User;
    const fileId = typeof req.params.fileId === 'string' ? req.params.fileId.trim() : '';

    if (!fileId) {
      return res.status(400).json({ message: 'fileId is required' });
    }

    const result = await downloadFromGoogleDriveUploadToGCSAndExtractText(user, fileId);
    return res.status(200).json({
      message: 'Drive file downloaded, uploaded to GCS, and OCR text extracted successfully.',
      fileId,
      ...result,
    });
  } catch (error) {
    if (error instanceof GoogleAuthError) {
      return res.status(error.code).json({ message: error.message });
    }

    return res.status(500).json({
      message: 'Failed to process Google Drive file.',
      error,
    });
  }
});

export default router;