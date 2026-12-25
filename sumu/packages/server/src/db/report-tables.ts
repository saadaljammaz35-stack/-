/** جداول 0016_economy_days.sql. */
export interface ReportTables {
  economy_days: {
    world_id: string;
    day_key: string;
    active_players: number;
    recorded_at: Date;
  };
  economy_flows: {
    world_id: string;
    day_key: string;
    currency: string;
    kind: string;
    entries: number;
    net_minor: bigint;
  };
  economy_supply: {
    world_id: string;
    day_key: string;
    currency: string;
    minor: bigint;
  };
}
