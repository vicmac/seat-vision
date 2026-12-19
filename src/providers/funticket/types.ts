/**
 * Provider-isolated TypeScript DTOs for Funticket (`PlanoSala-*.js`, `JsonButacasOcupadas-*.js`,
 * and `CompraAjax.getProductosSesion.dwr`).
 * Strictly isolated from any Superboletos or Boletomovil provider modules.
 */

export interface FunticketButacaRaw {
  idZona: number;
  idButaca: number;
  litFila?: string;
  litButaca?: string;
  t?: number;
  [key: string]: unknown;
}

export interface FunticketZonaRaw {
  idGrupoZonas?: number;
  idZona: number;
  litZona: string;
  numerada: boolean | number;
  aforo?: number;
  color?: string;
  orden?: number;
  idPlanoSala?: number;
  butacas?: FunticketButacaRaw[];
  [key: string]: unknown;
}

export type FunticketPlanoSalaPayload = FunticketZonaRaw[];

export type FunticketButacasOcupadasPayload = Array<number | string>;

export interface FunticketDwrZoneSummary {
  idZona: number;
  idGrupoZonas: number | null;
  idPlanoGz: number | null;
  litGrupoZonas: string | null;
  litZona: string;
  numerada: boolean;
  aforo: number;
  aforoZona: number;
  entradasVendidas: number;
  entradasReservadas: number;
  entradasBloqueadas: number;
  entradasPromo: number;
  price: number | null;
  currency: string;
  orden: number | null;
}

export interface FunticketDwrParsedPayload {
  idSesion: string | null;
  zones: FunticketDwrZoneSummary[];
}
