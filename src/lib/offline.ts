import type { OfflineDocumentDraft, OfflineReportDraft, Project } from '../shared/types';

function queueKey(userId: string): string {
  return `gfn_offline_reports_${userId}`;
}

function docQueueKey(userId: string): string {
  return `gfn_offline_docs_${userId}`;
}

function cacheKey(userId: string): string {
  return `gfn_cached_projects_${userId}`;
}

export function getOfflineQueue(userId: string): OfflineReportDraft[] {
  try {
    const raw = localStorage.getItem(queueKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function addOfflineReportDraft(userId: string, draft: OfflineReportDraft): OfflineReportDraft[] {
  const current = getOfflineQueue(userId);
  const next = [draft, ...current];
  localStorage.setItem(queueKey(userId), JSON.stringify(next));
  return next;
}

export function removeSyncedOfflineDrafts(userId: string, syncedIds: string[]): OfflineReportDraft[] {
  const syncedSet = new Set(syncedIds);
  const next = getOfflineQueue(userId).filter((d) => !syncedSet.has(d.client_offline_id));
  localStorage.setItem(queueKey(userId), JSON.stringify(next));
  return next;
}

export function getOfflineDocQueue(userId: string): OfflineDocumentDraft[] {
  try {
    const raw = localStorage.getItem(docQueueKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function addOfflineDocDraft(userId: string, draft: OfflineDocumentDraft): OfflineDocumentDraft[] {
  const current = getOfflineDocQueue(userId);
  const next = [draft, ...current];
  localStorage.setItem(docQueueKey(userId), JSON.stringify(next));
  return next;
}

export function removeSyncedOfflineDocDrafts(userId: string, syncedIds: string[]): OfflineDocumentDraft[] {
  const syncedSet = new Set(syncedIds);
  const next = getOfflineDocQueue(userId).filter((d) => !syncedSet.has(d.client_offline_id));
  localStorage.setItem(docQueueKey(userId), JSON.stringify(next));
  return next;
}

export function cacheAssignedProjects(userId: string, projects: Project[]): void {
  try {
    localStorage.setItem(cacheKey(userId), JSON.stringify(projects));
  } catch {
    // ignore storage quota errors
  }
}

export function getCachedProjects(userId: string): Project[] {
  try {
    const raw = localStorage.getItem(cacheKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
