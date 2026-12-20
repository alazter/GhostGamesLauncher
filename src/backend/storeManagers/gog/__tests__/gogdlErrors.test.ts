import { detectGogdlTransferFailure } from '../gogdlErrors'

describe('detectGogdlTransferFailure', () => {
  test('detects gogdl insufficient disk space exit on Windows even without res.error', () => {
    const failure = detectGogdlTransferFailure(
      {
        stdout: [
          '[V2] INFO: Initialized V2 Download Manager',
          '(53.32194271218032, \'GB\') 57254000027',
          '(53.704163286834955, \'GB\') 57664406244',
          'Unable to proceed, Not enough disk space'
        ].join('\n'),
        stderr: ''
      },
      {
        title: 'Middle-earth: Shadow of Mordor',
        installPath: 'S:\\Alazter Games',
        operation: 'install'
      }
    )

    expect(failure).toMatch(/Espaço em disco insuficiente/i)
    expect(failure).toContain('S:\\Alazter Games')
    expect(failure).toContain('Middle-earth: Shadow of Mordor')
  })

  test('detects critical or traceback failures in stderr/stdout', () => {
    const failure = detectGogdlTransferFailure(
      {
        stdout: '',
        stderr: 'Traceback (most recent call last):\nRuntimeError: boom'
      },
      {
        title: 'The Settlers 4',
        installPath: 'E:\\Games',
        operation: 'update'
      }
    )

    expect(failure).toMatch(/GOGDL interrompeu o download/i)
    expect(failure).toContain('atualizar')
  })

  test('rejects phantom zero-byte or missing-directory install', () => {
    const missingDir = detectGogdlTransferFailure(
      { stdout: 'done', stderr: '' },
      {
        title: 'Shadow of Mordor',
        installPath: 'S:\\Alazter Games\\Shadow of Mordor',
        operation: 'install',
        expectedDiskSize: 57664406244,
        actualDiskSize: 0,
        installPathExists: false
      }
    )
    expect(missingDir).toMatch(/Nenhum arquivo/i)

    const validInstall = detectGogdlTransferFailure(
      { stdout: 'Progress: 100.00', stderr: '' },
      {
        title: 'The Settlers 4',
        installPath: 'S:\\Alazter Games\\Settlers 4 Gold',
        operation: 'install',
        expectedDiskSize: 726000000,
        actualDiskSize: 726000000,
        installPathExists: true
      }
    )
    expect(validInstall).toBeNull()
  })

  test('returns null when download was manually aborted', () => {
    const res = detectGogdlTransferFailure(
      {
        stdout: 'Unable to proceed, Not enough disk space',
        stderr: '',
        abort: true
      },
      {
        title: 'Shadow of Mordor',
        installPath: 'S:\\Alazter Games',
        operation: 'install'
      }
    )
    expect(res).toBeNull()
  })
})
