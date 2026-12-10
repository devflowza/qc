/**
 * Schema migrations, oldest first. Each is applied once, in its own
 * transaction, and recorded in the schema_migration table.
 *
 * To change the schema, add a new numbered module and list it here.
 * Never edit a migration that has been released.
 */
import * as initial from './0001_initial';

export type Migration = { id: string; sql: string };

export const MIGRATIONS: Migration[] = [initial];
