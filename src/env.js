import dotenv from 'dotenv';

// Imported first so that .env is loaded before other modules read it. "quiet"
// matters: dotenv prints to stdout by default, which would corrupt stdio mode.
dotenv.config({ quiet: true });
