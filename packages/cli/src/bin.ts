#!/usr/bin/env node
import process from 'node:process';

import { runCli } from './run.js';

process.exitCode = runCli(process.argv.slice(2));
