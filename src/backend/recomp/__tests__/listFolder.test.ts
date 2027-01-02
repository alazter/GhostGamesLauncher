import { mkdir, mkdtemp, readdir, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { listFolderRecursive } from '../listFolder'

test('lists the same paths, in the same order, as a plain recursive readdir', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ghost-list-folder-'))
  try {
    await mkdir(join(root, 'switch', 'dlcs [x]', 'empty'), { recursive: true })
    await mkdir(join(root, 'wiiu'))
    await writeFile(join(root, 'a.nsp'), '')
    await writeFile(join(root, 'switch', 'Pokémon [0100].xci'), '')
    await writeFile(join(root, 'switch', 'dlcs [x]', 'd.nsp'), '')
    await writeFile(join(root, 'wiiu', 'z.wua'), '')

    const listed = await listFolderRecursive(root)
    expect(listed).toHaveLength(8)
    expect(listed).toEqual(await readdir(root, { recursive: true }))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('rejects when the folder does not exist', async () => {
  await expect(
    listFolderRecursive(join(tmpdir(), 'ghost-missing-folder'))
  ).rejects.toThrow()
})
