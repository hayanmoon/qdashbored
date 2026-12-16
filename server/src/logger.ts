import pino from 'pino'

const level = process.env.LOG_LEVEL?.trim() || 'info'

export const logger = pino({
  level,
  redact: [
    'req.headers.authorization',
    'req.headers.cookie',
    'headers.authorization',
    'headers.cookie',
    'authorization',
    'cookie',
    '*.headers.authorization',
    '*.headers.cookie',
  ],
})
