/**
 * Provider-isolated TypeScript DTOs for Boletomovil (`/v3-ticket-online/venue`).
 * Strictly isolated from any Superboletos provider modules.
 */

export interface BoletomovilFeeInfoRaw {
  pctFee?: number | null;
  fixedFee?: number | null;
  isFixedFeeBySeat?: number | null;
  rounded?: number | null;
}

export interface BoletomovilSectionExtrasRaw {
  textColor?: string;
  maxConsecutiveSeats?: number;
  [key: string]: unknown;
}

export interface BoletomovilSectionRaw {
  id: number;
  name: string;
  code?: string;
  companion?: number;
  numbered: number;
  price?: number;
  exchange_price?: number | null;
  availability: number;
  total: number;
  sectionID?: number;
  zoneID?: number;
  min?: number;
  max?: number;
  multiple?: number;
  description?: string | null;
  lockInSold?: number;
  priceWithoutFee?: number;
  feeInfo?: BoletomovilFeeInfoRaw;
  availabilityWithoutResale?: number;
  extras?: BoletomovilSectionExtrasRaw;
  [key: string]: unknown;
}

export interface BoletomovilZoneRaw {
  id: number;
  name: string;
  color?: string;
  price?: number;
  currency?: string;
  sections?: BoletomovilSectionRaw[];
  priceWithoutFee?: number;
  feeInfo?: BoletomovilFeeInfoRaw;
  [key: string]: unknown;
}

export interface BoletomovilEventInfoRaw {
  id?: number | string;
  name?: string;
  date?: string;
  venue?: string;
  [key: string]: unknown;
}

export interface BoletomovilVenueResponseRaw {
  event?: BoletomovilEventInfoRaw;
  zones?: BoletomovilZoneRaw[];
  [key: string]: unknown;
}
