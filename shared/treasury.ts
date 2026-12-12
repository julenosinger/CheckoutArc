export interface TreasuryChoice {
  revision: number
  accountId: string | null
}

export interface TreasuryView extends TreasuryChoice {
  token: string
  accounts: { id: string; name: string; suffix: string }[]
  state: 'unconfigured' | 'offline' | 'ready'
  canRegister: boolean
}
