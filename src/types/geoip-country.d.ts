declare module 'geoip-country' {
  export interface GeoipCountryResult {
    country?: string;
    name?: string;
    continent_name?: string;
  }
  export function lookup(ip: string): GeoipCountryResult | null;
}
