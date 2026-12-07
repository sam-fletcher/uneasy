import { apiFetch } from './client';
import type { RecordRow } from './types';

export function getFullRecord(gameID: string | number): Promise<{ rows: RecordRow[] }> {
	return apiFetch(`/tables/${gameID}/record`);
}
