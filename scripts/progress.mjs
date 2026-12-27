import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { nextAttempt } from '#app/core/attempts'
import { advance, progressView } from '#app/core/practice'
import { stageInfo } from '#app/content/training'

export function openProgress(filename) {
  mkdirSync(dirname(filename),{recursive:true})
  const db = new DatabaseSync(filename)
  db.exec(`CREATE TABLE IF NOT EXISTS attempts (
    question_id TEXT PRIMARY KEY NOT NULL,
    option_id TEXT,
    max_hint INTEGER NOT NULL CHECK (max_hint BETWEEN 0 AND 4),
    submitted_at INTEGER,
    CHECK ((option_id IS NULL) = (submitted_at IS NULL))
  ) STRICT`)
  const rows = db.prepare(`SELECT question_id AS questionId, option_id AS optionId,
    max_hint AS maxHint, submitted_at AS submittedAt FROM attempts ORDER BY question_id`)
  const write = db.prepare(`INSERT INTO attempts (question_id,option_id,max_hint,submitted_at)
    VALUES (?,?,?,?) ON CONFLICT(question_id) DO UPDATE SET
    option_id=excluded.option_id, max_hint=excluded.max_hint, submitted_at=excluded.submitted_at`)

  db.exec('CREATE TABLE IF NOT EXISTS practice_progress (id TEXT PRIMARY KEY, state TEXT NOT NULL) STRICT')
  const practiceRows = db.prepare('SELECT id,state FROM practice_progress')
  const find = db.prepare('SELECT state FROM practice_progress WHERE id=?')
  const upsert = db.prepare('INSERT INTO practice_progress VALUES (?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state')
  return {
    practiceAll() {
      return Object.fromEntries(practiceRows.all().map(row=>[row.id,JSON.parse(row.state)]))
    },
    practiceSave(q, body, now, path) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const records = {}
        const ids=new Set([q.id,q.previousId,q.reviewedId,...(q.sameTaskIds??[]),...(q.referenceIds??[])])
        if (path) for (const id of [path.initial,path.variant,path.retest]) ids.add(id)
        for (const id of ids) {
          if (!id) continue
          const row = find.get(id)
          if (row) records[id] = JSON.parse(row.state)
        }
        const time = now()
        const record = advance(q,records[q.id],body,time,stageInfo(q,path,records,time))
        upsert.run(q.id,JSON.stringify(record))
        db.exec('COMMIT')
        return progressView(q,record)
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      }
    },
    all: () => rows.all(),
    save(exercises, id, body, now) {
      // 同库多实例也要先取得写锁，再检查首次提交与最高提示。
      db.exec('BEGIN IMMEDIATE')
      try {
        const records = rows.all()
        const record = nextAttempt(exercises,records,id,body,now())
        if (!records.includes(record)) {
          write.run(id,record.optionId,record.maxHint,record.submittedAt)
        }
        db.exec('COMMIT')
        return record
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      }
    },
    close: () => db.close()
  }
}
