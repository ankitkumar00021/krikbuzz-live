import { Router } from 'express';
import { handleLogin, handleSignup } from '../controllers/auth.controller';
import { validateRequest } from '../middleware/validate';
import { loginSchema, signupSchema } from '../validators/auth.validator';

export const authRouter = Router();

authRouter.post('/signup', validateRequest({ body: signupSchema }), handleSignup);
authRouter.post('/login', validateRequest({ body: loginSchema }), handleLogin);
