import { Router } from 'express';
import { signToken, verifyPassword } from '../middleware/auth.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createAuthRouter({ repo, requireAuth }) {
  const router = Router();

  router.post('/signup', (req, res) => {
    const { email, password, name } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanPassword = typeof password === 'string' ? password : '';

    if (!EMAIL_RE.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    if (cleanName.length < 2 || cleanName.length > 60) {
      return res.status(400).json({ error: 'Name must be between 2 and 60 characters.' });
    }
    if (cleanPassword.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (repo.findUserByEmail(cleanEmail)) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    // Never trust client-supplied role; always assign 'fan' on public signup
    const user = repo.createUser({ email: cleanEmail, name: cleanName, password: cleanPassword, role: 'fan' });
    const token = signToken(user);
    return res.status(201).json({ token, user });
  });

  router.post('/login', (req, res) => {
    const { email, password } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanPassword = typeof password === 'string' ? password : '';
    if (!cleanEmail || !cleanPassword) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const record = repo.findUserByEmail(cleanEmail);
    if (!record || !verifyPassword(cleanPassword, record.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    const user = { id: record.id, email: record.email, name: record.name, role: record.role };
    const token = signToken(user);
    return res.json({ token, user });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
