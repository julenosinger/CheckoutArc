// The Compass runner supplies this module at deploy time. Only the fields
// consumed by compass-deploy.ts are required to type-check the standalone repo.
declare module '@circlefin/compass-chains' {
  export function getChain(id: string): {
    name: string
    explorerUrl?: string
    nativeCurrency: { symbol: string }
    forkTooling?: unknown
  }
}
