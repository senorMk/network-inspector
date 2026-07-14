/**
 * Projects & runs persistence on the local filesystem.
 *
 * Layout (rooted at the app data dir):
 *   projects/<slug>/project.json
 *   projects/<slug>/runs/monitor-<timestamp>/{requests,websockets}.ndjson, ...
 *
 * A run is addressed app-wide by an opaque runId = "<slug>::<runFolder>".
 */

import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  CaptureSettings,
  CaptureStats,
  Project,
  RunMeta
} from '@shared/types'
import { DEFAULT_SETTINGS, EMPTY_STATS } from '@shared/types'

const RUN_SEP = '::'

export function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base || 'project'
}

export function makeRunId(slug: string, folder: string): string {
  return `${slug}${RUN_SEP}${folder}`
}

export function parseRunId(runId: string): { slug: string; folder: string } {
  const idx = runId.indexOf(RUN_SEP)
  if (idx === -1) throw new Error(`Invalid runId: ${runId}`)
  return { slug: runId.slice(0, idx), folder: runId.slice(idx + RUN_SEP.length) }
}

export class Store {
  readonly projectsDir: string

  constructor(readonly root: string) {
    this.projectsDir = join(root, 'projects')
  }

  async init(): Promise<void> {
    await mkdir(this.projectsDir, { recursive: true })
    // Ensure a default project always exists for ad-hoc URLs.
    if (!existsSync(join(this.projectsDir, 'default'))) {
      await this.writeProject({
        slug: 'default',
        name: 'Default',
        baseUrl: '',
        createdAt: Date.now(),
        settings: { ...DEFAULT_SETTINGS }
      })
    }
  }

  // ── Projects ───────────────────────────────────────────────────────────

  private projectDir(slug: string): string {
    return join(this.projectsDir, slug)
  }

  private async writeProject(p: Project): Promise<void> {
    await mkdir(join(this.projectDir(p.slug), 'runs'), { recursive: true })
    await writeFile(join(this.projectDir(p.slug), 'project.json'), JSON.stringify(p, null, 2), 'utf8')
  }

  async listProjects(): Promise<Project[]> {
    let entries: string[] = []
    try {
      entries = await readdir(this.projectsDir)
    } catch {
      return []
    }
    const projects: Project[] = []
    for (const slug of entries) {
      const p = await this.readProject(slug)
      if (p) projects.push(p)
    }
    return projects.sort((a, b) => a.name.localeCompare(b.name))
  }

  async readProject(slug: string): Promise<Project | null> {
    try {
      const raw = await readFile(join(this.projectDir(slug), 'project.json'), 'utf8')
      const parsed = JSON.parse(raw) as Project
      parsed.settings = { ...DEFAULT_SETTINGS, ...parsed.settings }
      return parsed
    } catch {
      return null
    }
  }

  async createProject(input: { name: string; baseUrl: string }): Promise<Project> {
    let slug = slugify(input.name)
    // Ensure uniqueness.
    let n = 1
    while (existsSync(this.projectDir(slug))) {
      slug = `${slugify(input.name)}-${++n}`
    }
    const project: Project = {
      slug,
      name: input.name.trim() || slug,
      baseUrl: input.baseUrl.trim(),
      createdAt: Date.now(),
      settings: { ...DEFAULT_SETTINGS }
    }
    await this.writeProject(project)
    return project
  }

  async updateProjectSettings(slug: string, settings: CaptureSettings): Promise<Project> {
    const p = await this.readProject(slug)
    if (!p) throw new Error(`Project not found: ${slug}`)
    p.settings = { ...settings }
    await this.writeProject(p)
    return p
  }

  async deleteProject(slug: string): Promise<void> {
    if (slug === 'default') throw new Error('Cannot delete the default project')
    await rm(this.projectDir(slug), { recursive: true, force: true })
  }

  // ── Runs ───────────────────────────────────────────────────────────────

  private runsDir(slug: string): string {
    return join(this.projectDir(slug), 'runs')
  }

  runDir(runId: string): string {
    const { slug, folder } = parseRunId(runId)
    return join(this.runsDir(slug), folder)
  }

  /** Create a new run directory and its initial meta. */
  async createRun(slug: string, baseUrl: string, ts: number): Promise<RunMeta> {
    const folder = `monitor-${ts}`
    const dir = join(this.runsDir(slug), folder)
    await mkdir(dir, { recursive: true })
    const meta: RunMeta = {
      id: makeRunId(slug, folder),
      projectSlug: slug,
      dir,
      baseUrl,
      startedAt: ts,
      scrubbed: false,
      stats: { ...EMPTY_STATS }
    }
    await this.writeRunMeta(meta)
    return meta
  }

  private async writeRunMeta(meta: RunMeta): Promise<void> {
    await writeFile(join(meta.dir, 'run.json'), JSON.stringify(meta, null, 2), 'utf8')
  }

  async finalizeRun(runId: string, endedAt: number, stats: CaptureStats): Promise<RunMeta> {
    const meta = await this.readRunMeta(runId)
    if (!meta) throw new Error(`Run not found: ${runId}`)
    meta.endedAt = endedAt
    meta.stats = stats
    await this.writeRunMeta(meta)
    return meta
  }

  async readRunMeta(runId: string): Promise<RunMeta | null> {
    const dir = this.runDir(runId)
    try {
      const raw = await readFile(join(dir, 'run.json'), 'utf8')
      const meta = JSON.parse(raw) as RunMeta
      meta.dir = dir // normalize in case the app data dir moved
      meta.scrubbed = existsSync(join(dir, '.scrubbed'))
      return meta
    } catch {
      return null
    }
  }

  async listRuns(slug: string): Promise<RunMeta[]> {
    let folders: string[] = []
    try {
      folders = await readdir(this.runsDir(slug))
    } catch {
      return []
    }
    const metas: RunMeta[] = []
    for (const folder of folders) {
      if (!folder.startsWith('monitor-')) continue
      const meta = await this.readRunMeta(makeRunId(slug, folder))
      if (meta) metas.push(meta)
    }
    return metas.sort((a, b) => b.startedAt - a.startedAt)
  }

  async markScrubbed(runId: string): Promise<RunMeta> {
    const meta = await this.readRunMeta(runId)
    if (!meta) throw new Error(`Run not found: ${runId}`)
    meta.scrubbed = true
    return meta
  }

  async deleteRun(runId: string): Promise<void> {
    await rm(this.runDir(runId), { recursive: true, force: true })
  }

  async runExists(runId: string): Promise<boolean> {
    try {
      await stat(this.runDir(runId))
      return true
    } catch {
      return false
    }
  }
}
