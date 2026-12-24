import {DatabaseSync} from 'node:sqlite'
import {expect,it} from 'vitest'
import {editDetails,migrateDetails,privateDetails,uniqueTitle} from '../server/details.ts'

it('S05 upgrades S04 in place and resolves names across notes and tracks',()=>{
  const db=new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE user(id TEXT PRIMARY KEY);
      INSERT INTO user VALUES('owner'),('another');
      CREATE TABLE tracks(id TEXT PRIMARY KEY,owner TEXT,title TEXT COLLATE NOCASE,createdAt INTEGER,UNIQUE(owner,title));
      INSERT INTO tracks VALUES('old','owner','Autumn',1),('foreign','another','Untitled 1',1);
    `)
    migrateDetails(db)
    expect(privateDetails(db,'owner','old')).toEqual({title:'Autumn',description:''})
    const addNote=db.prepare('INSERT INTO notes(id,owner,title) VALUES(?,?,?)')
    addNote.run('one','owner',uniqueTitle(db,'owner','   '))
    addNote.run('two','owner',uniqueTitle(db,'owner',''))
    expect(db.prepare('SELECT title FROM notes ORDER BY rowid').all().map(row=>row.title))
      .toEqual(['Untitled 1','Untitled 2'])
    const description='A first line\n\n  A second verse.  \n'
    expect(editDetails(db,'owner','old',{title:' ',description})).toEqual({title:'Untitled 3',description})
    expect(editDetails(db,'owner','old',{title:' Untitled 3 '})).toEqual({title:'Untitled 3',description})
    expect(uniqueTitle(db,'owner','untitled 1',{kind:'note',id:'one'})).toBe('untitled 1')
    expect(uniqueTitle(db,'owner','untitled 1',{kind:'track',id:'one'})).toBe('untitled 1 1')
    db.exec("DELETE FROM notes WHERE id='two'")
    expect(uniqueTitle(db,'owner','')).toBe('Untitled 2')
    addNote.run('three','owner','  CAFÉ ')
    expect(editDetails(db,'owner','old',{title:' cafe\u0301 '})?.title).toBe('cafe\u0301 1')
    expect(editDetails(db,'owner','old',{title:' Café 1 '})?.title).toBe('Café 1')
    expect(uniqueTitle(db,'owner','Café')).toBe('Café 2')
    expect(editDetails(db,'another','old',{description:'should not change'})).toBeUndefined()
    migrateDetails(db)
    expect(privateDetails(db,'owner','old')).toEqual({title:'Café 1',description})
    expect(editDetails(db,'owner','old',{description:''})).toEqual({title:'Café 1',description:''})
  } finally {db.close()}
})
