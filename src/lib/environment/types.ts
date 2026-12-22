export type Site={id:string;code:string;name:string;kind:'storage'|'field';note:string;active:boolean;recovery_days:number}
export type Device={id:string;code:string;name:string;model:string;serial:string;interval_seconds:number;retention_days:number|null;note:string}
export type Assignment={id:string;device_id:string;site_id:string;valid_from:string;valid_to:string|null;interval_seconds:number;reason:string}
export type SiteField={id:string;site_id:string;field_id:string;valid_from:string;valid_to:string|null}
export type Summary={site_id:string;observed_at:string;temperature_c:number;relative_humidity_pct:number;absolute_humidity_g_m3:number|null;dew_point_c:number|null;vpd_kpa:number|null;imported_at:string|null;expected_interval:number}
export type ImportRecord={id:string;assignment_id:string;file_name:string;sha256:string;file_size:number;status:'committed'|'conflict'|'canceled';row_count:number;new_count:number;duplicate_count:number;conflict_count:number;min_at:string;max_at:string;imported_at:string;collected_at:string|null;cancel_reason:string|null;imported_by:string}
export type Bucket={site_id:string;bucket:string;count:number;slots:number;min:number|null;max:number|null;avg:number|null;expected:number;common_slots:number|null}
export type Rule={id:string;site_id:string;metric:string;operator:'gte'|'lte';threshold:number;minutes:number;enabled:boolean}
