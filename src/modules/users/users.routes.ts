import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../../middleware/authenticate';
import { validateBody } from '../../middleware/validate';
import { ApiError } from '../../utils/ApiError';
import { asyncHandler } from '../../utils/asyncHandler';
import * as controller from './users.controller';
import { changePasswordSchema, updateProfileSchema } from './users.validation';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!file.mimetype.startsWith('image/')) {
      callback(new ApiError(400, 'INVALID_FILE_TYPE', 'Only image uploads are allowed'));
      return;
    }
    callback(null, true);
  },
});

export const usersRouter = Router();

usersRouter.use(authenticate);

usersRouter.get('/profile', asyncHandler(controller.getProfile));
usersRouter.patch(
  '/profile',
  validateBody(updateProfileSchema),
  asyncHandler(controller.updateProfile),
);
usersRouter.patch(
  '/password',
  validateBody(changePasswordSchema),
  asyncHandler(controller.changePassword),
);
usersRouter.post('/avatar', upload.single('image'), asyncHandler(controller.uploadAvatar));
