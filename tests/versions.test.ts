import { DatabaseSync } from 'node:sqlite'
import { expect,it } from 'vitest'
import { defaults,migrateVersions,updateVersion,versionList } from '../server/versions.ts'
import { editDetails,migrateDetails } from '../server/details.ts'

it('S08 upgrades an existing recording in place and preserves version-specific data across restarts',()=>{
  const db=new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE user(id TEXT PRIMARY KEY);
      INSERT INTO user VALUES('owner'),('listener');
      CREATE TABLE tracks(id TEXT PRIMARY KEY,owner TEXT,title TEXT,createdAt INTEGER,description TEXT);
      INSERT INTO tracks VALUES('song','owner','Sunrise',1,'Quiet intro');
      CREATE TABLE track_versions (
        id TEXT PRIMARY KEY, trackId TEXT REFERENCES tracks(id), ordinal INTEGER, name TEXT,
        visibility TEXT, originalName TEXT, format TEXT, codec TEXT, bytes INTEGER, seconds REAL,
        sha256 TEXT, UNIQUE(trackId,ordinal)
      );
      INSERT INTO track_versions VALUES('first','song',1,'Version 1','public','one.wav','wav','pcm',80,4,'original');
    `)
    migrateDetails(db)
    db.exec(`
      INSERT INTO version_access VALUES('listener','first');
      INSERT INTO track_covers VALUES('first','art',X'1234');
    `)
    migrateVersions(db)
    expect(db.prepare(defaults).get('owner')).toMatchObject({versionId:'first',coverId:'art',shared:1,defaultOrdinal:1})
    expect(versionList(db,'owner','song')?.nextOrdinal).toBe(2)
    expect(versionList(db,'other','song')).toBeUndefined()
    db.exec(`
      INSERT INTO track_versions VALUES('second','song',2,'Version 2','private','two.wav','wav','pcm',80,4,'new','request');
      UPDATE tracks SET lastOrdinal=2;
    `)
    expect(updateVersion(db,'other','song','second',{makeDefault:true})).toBeUndefined()
    expect(updateVersion(db,'owner','song','second',{makeDefault:true})?.versions[0].shared).toBe(0)
    editDetails(db,'owner','song',{cover:Buffer.from('second cover')},'second')
    editDetails(db,'owner','song',{cover:Buffer.from('new first cover')},'first')
    migrateVersions(db)
    expect(db.prepare(defaults).get('owner')).toMatchObject({versionId:'second',shared:0,defaultOrdinal:2})
    expect(versionList(db,'owner','song')?.nextOrdinal).toBe(3)
    expect(db.prepare('SELECT description FROM tracks').get()?.description).toBe('Quiet intro')
    const artwork=db.prepare('SELECT webp FROM track_covers WHERE versionId=?')
    expect(Buffer.from(artwork.get('first')!.webp as Uint8Array).toString()).toBe('new first cover')
    expect(Buffer.from(artwork.get('second')!.webp as Uint8Array).toString()).toBe('second cover')
  } finally {db.close()}
})
