import { describe, expect, it } from 'vitest'
import {
  CreateIntakeSessionSchema,
  DeleteIntakeLineResponseSchema,
  IntakeLineOriginSchema,
  IntakeLineSchema,
  IntakeModeSchema,
  IntakeSessionDetailSchema,
  IntakeSessionListResponseSchema,
  IntakeSessionStatusSchema,
  IntakeSessionSummarySchema,
  LookupStatusSchema,
  ScanBarcodeResponseSchema,
  ScanBarcodeSchema,
  SyncStatusSchema,
  TaxSourceSchema,
  UpdateIntakeLineSchema,
  UpdateIntakeSessionSchema,
} from '../index.js'

describe('@surto/shared order-intake contracts', () => {
  it('validates canonical domain enums for sessions, lines, lookups, taxes, and sync', () => {
    expect(IntakeSessionStatusSchema.options).toEqual(['open', 'completed'])
    expect(IntakeModeSchema.options).toEqual(['assisted', 'auto'])
    expect(IntakeLineOriginSchema.options).toEqual(['alegra_existing', 'local_draft'])
    expect(LookupStatusSchema.options).toEqual(['idle', 'pending', 'ready', 'no_match', 'error'])
    expect(SyncStatusSchema.options).toEqual(['pending', 'synced', 'partial', 'error'])
    expect(TaxSourceSchema.options).toEqual(['invoice', 'alegra', 'ai_suggested', 'manual'])
  })

  it('trims barcodes in ScanBarcodeSchema and rejects blank values', () => {
    expect(ScanBarcodeSchema.parse({ barcode: '  7702057011234  ' })).toEqual({
      barcode: '7702057011234',
    })
    expect(() => ScanBarcodeSchema.parse({ barcode: '   ' })).toThrow()
    expect(() => ScanBarcodeSchema.parse({ barcode: '' })).toThrow()
  })

  it('validates IntakeSessionSummary, IntakeLine, IntakeSessionDetail, and ScanBarcodeResponse with string Alegra IDs', () => {
    const line = IntakeLineSchema.parse({
      id: 'line-1',
      sessionId: 'session-1',
      barcode: '7702057011234',
      origin: 'local_draft',
      alegraItemId: 42,
      alegraLookupStatus: 'idle',
      alegraLookupError: null,
      webEnrichStatus: 'idle',
      scannedQuantity: 3,
      syncedQuantity: 1,
      draftName: 'Acetaminofén 500mg',
      draftPresentation: 'Caja x 10 tabletas',
      draftDescription: null,
      draftSalePrice: 5500,
      draftUnitCost: 3200,
      draftTaxId: '1',
      taxSource: 'manual',
      alegraSnapshotJson: null,
      webSuggestionJson: null,
      hasMetadataWarning: false,
      approvedChanges: false,
      detectedPackHintJson: null,
      packagingRuleId: null,
      packScanCount: 0,
      syncStatus: 'partial',
      syncError: null,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:01:00.000Z',
    })

    expect(line.alegraItemId).toBe('42')
    expect(line.draftTaxId).toBe('1')

    const summary = IntakeSessionSummarySchema.parse({
      id: 'session-1',
      label: 'Pedido Copidrogas',
      status: 'open',
      mode: 'assisted',
      enrichExistingEnabled: false,
      lineCount: 1,
      totalUnits: 3,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:01:00.000Z',
    })

    const detail = IntakeSessionDetailSchema.parse({
      ...summary,
      lines: [line],
    })
    expect(detail.lines).toHaveLength(1)

    const list = IntakeSessionListResponseSchema.parse({ sessions: [summary] })
    expect(list.sessions).toHaveLength(1)

    const scanRes = ScanBarcodeResponseSchema.parse({ line, isNew: false })
    expect(scanRes.isNew).toBe(false)

    expect(DeleteIntakeLineResponseSchema.parse({ deletedId: 'line-1' })).toEqual({
      deletedId: 'line-1',
    })
  })

  it('validates session creation/update and line update payloads', () => {
    expect(CreateIntakeSessionSchema.parse({ label: '  Pedido Lunes  ' })).toEqual({
      label: 'Pedido Lunes',
    })
    expect(CreateIntakeSessionSchema.parse({})).toEqual({})

    expect(
      UpdateIntakeSessionSchema.parse({
        status: 'completed',
        mode: 'auto',
        enrichExistingEnabled: true,
      }),
    ).toEqual({
      status: 'completed',
      mode: 'auto',
      enrichExistingEnabled: true,
    })

    expect(
      UpdateIntakeLineSchema.parse({
        scannedQuantity: 5,
        draftName: '  Ibuprofeno 400mg  ',
        draftSalePrice: 8000,
      }),
    ).toEqual({
      scannedQuantity: 5,
      draftName: 'Ibuprofeno 400mg',
      draftSalePrice: 8000,
    })

    expect(() => UpdateIntakeLineSchema.parse({ scannedQuantity: 0 })).toThrow()
    expect(() => UpdateIntakeLineSchema.parse({ draftSalePrice: -100 })).toThrow()
  })
})
