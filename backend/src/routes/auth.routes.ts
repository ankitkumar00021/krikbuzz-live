import { Router } from 'express';
import { handleGetMe, handleLogin, handleSignup } from '../controllers/auth.controller';
import { authenticate } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import { loginSchema, signupSchema } from '../validators/auth.validator';

export const authRouter = Router();

authRouter.post('/signup', validateRequest({ body: signupSchema }), handleSignup);
authRouter.post('/login', validateRequest({ body: loginSchema }), handleLogin);
authRouter.get('/me', authenticate, handleGetMe);
