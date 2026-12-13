/**
 * Prints the database schema as SQL, for review by a database administrator.
 * Needs no database connection.
 *
 *   npm run --silent db:schema > schema.sql
 */
import { schemaSql } from '@/server/pg/migrate';

process.stdout.write(schemaSql());
