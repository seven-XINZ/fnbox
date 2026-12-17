import { api } from './client';

export type MediaServiceKind =
  | 'jellyfin' | 'emby' | 'plex' | 'qbittorrent' | 'transmission'
  | 'moviepilot' | 'sonarr' | 'radarr' | 'prowlarr' | 'navidrome' | 'audiobookshelf';

export interface MediaImageOption {
  value: string;
  label: string;
  source: 'official' | 'linuxserver' | 'community';
  recommended?: boolean;
  note?: string;
}

export interface MediaServiceCatalogItem {
  kind: MediaServiceKind;
  label: string;
  description: string;
  defaultPort: number;
  containerPort: number;
  image: string;
  imageOptions: MediaImageOption[];
}

export interface MediaServiceConfig {
  enabled: boolean;
  image: string;
  hostPort: number;
  containerPort: number;
  baseUrl: string;
  volumePath: string;
  hasApiKey?: boolean;
  apiKeyMasked?: string;
}

export interface MediaLibraryConfig {
  schema: 'fnbox-media-library/v1';
  updatedAt: string;
  downloadRoots: string[];
  libraryRoots: string[];
  tempRoots: string[];
  composeProject: string;
  composeDir: string;
  timezone: string;
  puid: number;
  pgid: number;
  restartPolicy: 'unless-stopped' | 'always' | 'on-failure' | 'no';
  services: Record<MediaServiceKind, MediaServiceConfig>;
  catalog?: MediaServiceCatalogItem[];
  workflow: {
    hardlink: boolean;
    copyFallback: boolean;
    organize: boolean;
    requireConfirm: boolean;
  };
}

export interface MediaContainerSnapshot {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  media: boolean;
  mounts: Array<{ source: string; destination: string; mode: string; rw: boolean }>;
  ports: Array<{ hostIp: string; hostPort: number; containerPort: number; proto: string }>;
}

export interface MediaPathSnapshot {
  path: string;
  exists: boolean;
  isDirectory: boolean;
  dev: number | null;
  mode: string;
  readable: boolean;
  writable: boolean;
  error?: string;
}

export interface MediaServerStatus {
  kind: MediaServiceKind;
  label: string;
  baseUrl: string;
  reachable: boolean;
  authenticated?: boolean;
  status?: number;
  version?: string;
  error?: string;
}

export interface MediaCheck {
  id: string;
  level: 'ok' | 'warn' | 'bad';
  title: string;
  detail: string;
}

export interface MediaLibrarySnapshot {
  generatedAt: string;
  config: MediaLibraryConfig;
  dockerAvailable: boolean;
  dockerError?: string;
  containers: MediaContainerSnapshot[];
  paths: MediaPathSnapshot[];
  servers: MediaServerStatus[];
  checks: MediaCheck[];
  hardware: { renderDri: boolean };
}

export interface MediaScanResult {
  scannedAt: string;
  roots: string[];
  fileCount: number;
  mediaCount: number;
  totalBytes: number;
  truncated: boolean;
  files: Array<{ path: string; relativePath: string; size: number; extension: string }>;
  errors: string[];
}

export interface MediaComposePreview {
  generatedAt: string;
  project: string;
  composeDir: string;
  composeYaml: string;
  services: MediaServiceKind[];
  checks: MediaCheck[];
  warnings: string[];
}

export interface MediaPlan {
  id: string;
  kind: string;
  target: string;
  risk: 'yellow' | 'red';
  summary: string;
  params: Record<string, unknown>;
  diff: Record<string, unknown>;
  impacts: string[];
  rollback: string;
  actor: string;
  createdAt: string;
  expiresAt: string;
  resourceVersion: string;
  state: 'planned' | 'applied' | 'failed';
  appliedAt?: string;
  result?: unknown;
  error?: string;
}

export interface MediaStackGuideDoc {
  label: string;
  url: string;
}

export interface MediaStackGuideField {
  label: string;
  value: string;
  note?: string;
  secret?: boolean;
}

export interface MediaStackGuideStep {
  title: string;
  detail: string;
  code?: string;
}

export interface MediaStackGuideMapping {
  mpField: string;
  value: string;
  note: string;
  secret?: boolean;
}

export interface MediaStackGuide {
  id: string;
  name: string;
  role: string;
  officialImage: string;
  nasObservedImage?: string;
  network: string;
  defaultPorts: number[];
  officialDocs: MediaStackGuideDoc[];
  sourceNote?: string;
  summary: string;
  nasObserved?: string;
  prerequisites: string[];
  fields: MediaStackGuideField[];
  steps: MediaStackGuideStep[];
  mpMappings: MediaStackGuideMapping[];
  verification: string[];
  safety: string[];
}

export interface MediaStackInspectionFinding {
  id: string;
  level: 'ok' | 'warn' | 'bad' | 'info';
  code: string;
  title: string;
  detail: string;
  serviceIds: string[];
  suggestion?: string;
}

export interface MediaStackInspectionMount {
  source: string;
  destination: string;
  mode: string;
  rw: boolean;
}

export interface MediaStackInspectionPort {
  hostIp: string;
  hostPort: number;
  containerPort: number;
  proto: string;
}

export interface MediaStackEndpointProbe {
  host: string;
  port: number;
  reachable: boolean;
  httpStatus?: number;
  error?: string;
}

export interface MediaStackInspectionContainer {
  expectedId: string;
  expectedName: string;
  matched: boolean;
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  networkMode: string;
  expectedPorts: number[];
  ports: MediaStackInspectionPort[];
  mounts: MediaStackInspectionMount[];
  probe?: MediaStackEndpointProbe;
  findings: MediaStackInspectionFinding[];
}

export interface MediaStackInspectionLink {
  id: string;
  label: string;
  from: string;
  to: string;
  expectedUrl: string;
  status: 'ok' | 'warn' | 'bad' | 'unknown';
  detail: string;
  probe?: MediaStackEndpointProbe;
}

export interface MediaStackInspectionSummary {
  total: number;
  matched: number;
  running: number;
  stopped: number;
  missing: number;
  reachableEndpoints: number;
  totalEndpoints: number;
  linksOk: number;
  linksWarn: number;
  linksBad: number;
  ok: number;
  warn: number;
  bad: number;
}

export interface MediaStackInspection {
  generatedAt: string;
  readOnly: true;
  dockerAvailable: boolean;
  dockerSocket: string;
  dockerError?: string;
  containers: MediaStackInspectionContainer[];
  links: MediaStackInspectionLink[];
  findings: MediaStackInspectionFinding[];
  summary: MediaStackInspectionSummary;
  boundary: string[];
}

export function fetchMediaStatus(): Promise<MediaLibrarySnapshot> {
  return api('/api/v1/media-library/status');
}

export function fetchMediaConfig(): Promise<{ config: MediaLibraryConfig }> {
  return api('/api/v1/media-library/config');
}

export function fetchMediaStackGuides(): Promise<{ guides: MediaStackGuide[] }> {
  return api('/api/v1/media-library/stack-guides');
}

export function fetchMediaStackInspection(): Promise<MediaStackInspection> {
  return api('/api/v1/media-library/stack-inspection');
}

export function saveMediaConfig(config: unknown): Promise<{ config: MediaLibraryConfig }> {
  return api('/api/v1/media-library/config', { method: 'PUT', body: JSON.stringify({ config }) });
}

export function revealMediaApiKey(kind: MediaServiceKind): Promise<{ kind: MediaServiceKind; apiKey: string; expiresInSec: number; revealedAt: string }> {
  return api('/api/v1/media-library/config/reveal', { method: 'POST', body: JSON.stringify({ kind }) });
}

export function scanMediaLibrary(input: { roots?: string[]; maxFiles?: number; maxDepth?: number }): Promise<MediaScanResult> {
  return api('/api/v1/media-library/scan', { method: 'POST', body: JSON.stringify(input) });
}

export function previewMediaCompose(input: {
  services?: MediaServiceKind[];
  composeDir?: string;
  project?: string;
}): Promise<MediaComposePreview> {
  return api('/api/v1/media-library/compose/preview', { method: 'POST', body: JSON.stringify(input) });
}

export function listMediaPlans(): Promise<{ plans: MediaPlan[] }> {
  return api('/api/v1/media-library/plans');
}

export function createMediaPlan(input: { kind: string; params?: Record<string, unknown> }): Promise<{ plan: MediaPlan }> {
  return api('/api/v1/media-library/plans', { method: 'POST', body: JSON.stringify(input) });
}

export function applyMediaPlan(id: string, input: { expectedVersion: string; confirm: string }): Promise<{ plan: MediaPlan }> {
  return api(`/api/v1/media-library/plans/${encodeURIComponent(id)}/apply`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
