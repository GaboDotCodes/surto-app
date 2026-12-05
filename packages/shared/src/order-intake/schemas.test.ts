import { describe, expect, it } from 'vitest'
import {
  AiExtractedInvoiceSchema,
  AiModelRoutingSchema,
  AiNormalizedWebSuggestionSchema,
  AiTaxSuggestionSchema,
  AlegraItemSnapshotSchema,
  AlegraStatusResponseSchema,
  ApiErrorCodeSchema,
  ConfirmInvoiceLineMatchInputSchema,
  CreateIntakeSessionSchema,
  DeleteIntakeLineResponseSchema,
  DetectedPackHintSchema,
  ExecuteSyncBatchInputSchema,
  IntakeLineOriginSchema,
  IntakeLineSchema,
  IntakeModeSchema,
  IntakeSessionDetailSchema,
  IntakeSessionListResponseSchema,
  IntakeSessionStatusSchema,
  IntakeSessionSummarySchema,
  InvoiceLineMatchTypeSchema,
  InvoiceReconciliationStatusSchema,
  LookupStatusSchema,
  LinkPackagingRuleInputSchema,
  LinkPackagingRuleResponseSchema,
  ORDER_INTAKE_SSE_EVENT_TYPES,
  OrderIntakeSseEventSchema,
  PackagingRuleListResponseSchema,
  PackagingRuleSchema,
  PriceSourceSchema,
  RetrySyncBatchInputSchema,
  ScanBarcodeResponseSchema,
  ScanBarcodeSchema,
  SseConnectionStatusSchema,
  SupplierInvoiceSchema,
  SupplierInvoiceSourceTypeSchema,
  SupplierSkuMappingSchema,
  SyncBatchItemActionSchema,
  SyncBatchItemSchema,
  SyncBatchItemStatusSchema,
  SyncBatchSchema,
  SyncBatchStatusSchema,
  SyncStatusSchema,
  TaxSourceSchema,
  UpdateIntakeLineSchema,
  UpdateIntakeSessionSchema,
  WebSuggestionProviderSchema,
  WebSuggestionSchema,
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

  it('validates AlegraItemSnapshotSchema and exposes typed alegraSnapshot on IntakeLineSchema', () => {
    const snapshot = AlegraItemSnapshotSchema.parse({
      name: 'Acetaminofén 500mg Caja x 10',
      description: 'Analgésico OTC',
      price: [{ idPriceList: 1, name: 'General', price: '8500' }],
      unitCost: 5200,
      taxes: [{ id: 3, name: 'IVA 19%', percentage: '19.00' }],
      status: 'inactive',
      warehouses: [{ id: '1', name: 'Principal', availableQuantity: '14' }],
      availableQuantity: 14,
    })

    expect(snapshot.price[0]?.idPriceList).toBe('1')
    expect(snapshot.price[0]?.price).toBe(8500)
    expect(snapshot.taxes[0]?.id).toBe('3')
    expect(snapshot.taxes[0]?.percentage).toBe(19)
    expect(snapshot.status).toBe('inactive')
    expect(snapshot.warehouses[0]?.availableQuantity).toBe(14)

    const line = IntakeLineSchema.parse({
      id: 'line-alegra',
      sessionId: 'session-1',
      barcode: '7702057011234',
      origin: 'alegra_existing',
      alegraItemId: '0196b4d2-7a80-7b1a-9f3c-444444444444',
      alegraLookupStatus: 'ready',
      alegraLookupError: null,
      webEnrichStatus: 'idle',
      scannedQuantity: 2,
      syncedQuantity: 0,
      draftName: null,
      draftPresentation: null,
      draftDescription: null,
      draftSalePrice: null,
      draftUnitCost: 5200,
      draftTaxId: '3',
      taxSource: 'alegra',
      alegraSnapshotJson: JSON.stringify(snapshot),
      alegraSnapshot: snapshot,
      webSuggestionJson: null,
      hasMetadataWarning: false,
      approvedChanges: false,
      detectedPackHintJson: null,
      packagingRuleId: null,
      packScanCount: 0,
      syncStatus: 'pending',
      syncError: null,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:01:00.000Z',
    })

    expect(line.alegraSnapshot?.name).toBe('Acetaminofén 500mg Caja x 10')
    expect(line.alegraSnapshot?.unitCost).toBe(5200)
    expect(line.alegraSnapshot?.status).toBe('inactive')
  })

  it('validates OrderIntakeSseEventSchema discriminated union for live session streaming', () => {
    expect(ORDER_INTAKE_SSE_EVENT_TYPES).toEqual([
      'connected',
      'heartbeat',
      'line_updated',
      'lookup_error',
      'sync_progress',
      'invoice_matched',
    ])
    expect(SseConnectionStatusSchema.options).toEqual([
      'disconnected',
      'connecting',
      'connected',
      'reconnecting',
    ])

    const connected = OrderIntakeSseEventSchema.parse({
      type: 'connected',
      sessionId: 'session-1',
      timestamp: '2026-12-05T12:00:00.000Z',
    })
    expect(connected.type).toBe('connected')

    const heartbeat = OrderIntakeSseEventSchema.parse({
      type: 'heartbeat',
      sessionId: 'session-1',
      timestamp: '2026-12-05T12:00:15.000Z',
    })
    expect(heartbeat.type).toBe('heartbeat')

    const line = IntakeLineSchema.parse({
      id: 'line-1',
      sessionId: 'session-1',
      barcode: '7702057011234',
      origin: 'local_draft',
      alegraItemId: null,
      alegraLookupStatus: 'no_match',
      alegraLookupError: null,
      webEnrichStatus: 'idle',
      scannedQuantity: 1,
      syncedQuantity: 0,
      draftName: null,
      draftPresentation: null,
      draftDescription: null,
      draftSalePrice: null,
      draftUnitCost: null,
      draftTaxId: null,
      taxSource: null,
      alegraSnapshotJson: null,
      webSuggestionJson: null,
      hasMetadataWarning: false,
      approvedChanges: false,
      detectedPackHintJson: null,
      packagingRuleId: null,
      packScanCount: 0,
      syncStatus: 'pending',
      syncError: null,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:01.000Z',
    })

    const lineUpdated = OrderIntakeSseEventSchema.parse({
      type: 'line_updated',
      sessionId: 'session-1',
      line,
      timestamp: '2026-12-05T12:00:01.000Z',
    })
    expect(lineUpdated.type).toBe('line_updated')

    const lookupError = OrderIntakeSseEventSchema.parse({
      type: 'lookup_error',
      sessionId: 'session-1',
      lineId: 'line-1',
      barcode: '7702057011234',
      source: 'alegra',
      message: 'Sin conexión con Alegra',
      timestamp: '2026-12-05T12:00:02.000Z',
    })
    expect(lookupError.type).toBe('lookup_error')

    const syncProgress = OrderIntakeSseEventSchema.parse({
      type: 'sync_progress',
      sessionId: 'session-1',
      batchId: 'batch-1',
      status: 'in_progress',
      completedCount: 3,
      totalCount: 10,
      message: 'Creando Borradores de Producto...',
      timestamp: '2026-12-05T12:00:03.000Z',
    })
    expect(syncProgress.type).toBe('sync_progress')

    const invoiceMatched = OrderIntakeSseEventSchema.parse({
      type: 'invoice_matched',
      sessionId: 'session-1',
      invoiceId: 'inv-1',
      matchedCount: 5,
      timestamp: '2026-12-05T12:00:04.000Z',
    })
    expect(invoiceMatched.type).toBe('invoice_matched')

    expect(() =>
      OrderIntakeSseEventSchema.parse({
        type: 'unknown_event',
        sessionId: 'session-1',
        timestamp: '2026-12-05T12:00:05.000Z',
      }),
    ).toThrow()
  })

  it('validates Lote de Sincronización schemas, inputs, and IntakeSessionDetail.syncBatches', () => {
    expect(SyncBatchStatusSchema.options).toEqual([
      'pending',
      'in_progress',
      'completed',
      'partial_error',
      'ambiguous_timeout',
    ])
    expect(SyncBatchItemActionSchema.options).toEqual([
      'create_item',
      'update_item',
      'adjust_inventory',
    ])
    expect(SyncBatchItemStatusSchema.options).toEqual([
      'pending',
      'completed',
      'failed',
      'ambiguous_timeout',
    ])
    expect(ApiErrorCodeSchema.options).toContain('AMBIGUOUS_ADJUSTMENT_CONFIRMATION_REQUIRED')
    expect(ApiErrorCodeSchema.options).toContain('INACTIVE_ITEM_REACTIVATION_REQUIRED')

    const item = SyncBatchItemSchema.parse({
      id: 'batch-item-1',
      batchId: 'batch-1',
      lineId: 'line-1',
      barcode: '7702057011234',
      action: 'create_item',
      status: 'completed',
      alegraItemId: 101,
      quantityDelta: 5,
      unitCost: 4200,
      errorMessage: null,
      createdAt: '2026-12-05T12:05:00.000Z',
      updatedAt: '2026-12-05T12:05:02.000Z',
    })
    expect(item.alegraItemId).toBe('101')

    const batch = SyncBatchSchema.parse({
      id: 'batch-1',
      sessionId: 'session-1',
      status: 'completed',
      alegraAdjustmentId: '0196b4d2-7a80-7b1a-9f3c-888888888888',
      summary: {
        createdCount: 1,
        updatedCount: 0,
        adjustedCount: 0,
        failedCount: 0,
        ambiguousCount: 0,
        totalItems: 1,
      },
      items: [item],
      createdAt: '2026-12-05T12:05:00.000Z',
      updatedAt: '2026-12-05T12:05:05.000Z',
    })
    expect(batch.alegraAdjustmentId).toBe('0196b4d2-7a80-7b1a-9f3c-888888888888')

    expect(
      ExecuteSyncBatchInputSchema.parse({
        lineIds: ['line-1'],
        confirmReactivateLineIds: ['line-2'],
        confirmAmbiguousAdjustmentRetry: true,
      }),
    ).toEqual({
      lineIds: ['line-1'],
      confirmReactivateLineIds: ['line-2'],
      confirmAmbiguousAdjustmentRetry: true,
    })

    expect(
      RetrySyncBatchInputSchema.parse({
        confirmAmbiguousAdjustmentRetry: true,
        confirmReactivateLineIds: ['line-2'],
      }),
    ).toEqual({
      confirmAmbiguousAdjustmentRetry: true,
      confirmReactivateLineIds: ['line-2'],
    })

    const detail = IntakeSessionDetailSchema.parse({
      id: 'session-1',
      label: 'Pedido Revisión Final',
      status: 'open',
      mode: 'auto',
      enrichExistingEnabled: false,
      lineCount: 0,
      totalUnits: 0,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:05:05.000Z',
      lines: [],
      syncBatches: [batch],
    })
    expect(detail.syncBatches).toHaveLength(1)
    expect(detail.syncBatches[0]?.id).toBe('batch-1')
  })

  it('validates WebSuggestionSchema, PriceSourceSchema, DetectedPackHintSchema, and typed enrichment fields on IntakeLineSchema', () => {
    expect(WebSuggestionProviderSchema.options).toEqual([
      'serper',
      'tavily',
      'cache',
      'fake',
      'none',
    ])

    const packHint = DetectedPackHintSchema.parse({
      isPack: true,
      suggestedUnitsPerPack: 10,
      matchedPhrase: 'caja x 10 sobres',
      rawTitle: 'Dolex Gripa Caja x 10 Sobres',
    })
    expect(packHint.isPack).toBe(true)
    expect(packHint.suggestedUnitsPerPack).toBe(10)

    const source = PriceSourceSchema.parse({
      store: 'Farmatodo',
      priceCop: 12500,
      url: 'https://www.farmatodo.com.co/producto/dolex',
    })
    expect(source.priceCop).toBe(12500)

    const suggestion = WebSuggestionSchema.parse({
      barcode: '7702057011234',
      title: 'Dolex Gripa Caja x 10 Sobres',
      presentation: 'Caja x 10 sobres',
      description: 'Analgésico antigripal para síntomas de gripa',
      imageUrl: 'https://cdn.farmatodo.com.co/dolex.jpg',
      averagePriceCop: 12800,
      minPriceCop: 12000,
      maxPriceCop: 13600,
      sourceCount: 3,
      sources: [source],
      provider: 'serper',
      detectedPackHint: packHint,
      fetchedAt: '2026-12-05T12:00:00.000Z',
    })
    expect(suggestion.averagePriceCop).toBe(12800)
    expect(suggestion.detectedPackHint?.suggestedUnitsPerPack).toBe(10)

    const line = IntakeLineSchema.parse({
      id: 'line-web',
      sessionId: 'session-1',
      barcode: '7702057011234',
      origin: 'local_draft',
      alegraItemId: null,
      alegraLookupStatus: 'no_match',
      alegraLookupError: null,
      webEnrichStatus: 'ready',
      scannedQuantity: 1,
      syncedQuantity: 0,
      draftName: suggestion.title,
      draftPresentation: suggestion.presentation,
      draftDescription: suggestion.description,
      draftSalePrice: suggestion.averagePriceCop,
      draftUnitCost: null,
      draftTaxId: null,
      taxSource: null,
      alegraSnapshotJson: null,
      webSuggestionJson: JSON.stringify(suggestion),
      webSuggestion: suggestion,
      hasMetadataWarning: false,
      approvedChanges: false,
      detectedPackHintJson: JSON.stringify(packHint),
      detectedPackHint: packHint,
      packagingRuleId: null,
      packScanCount: 0,
      syncStatus: 'pending',
      syncError: null,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:01:00.000Z',
    })

    expect(line.webSuggestion?.title).toBe('Dolex Gripa Caja x 10 Sobres')
    expect(line.webSuggestion?.averagePriceCop).toBe(12800)
    expect(line.detectedPackHint?.isPack).toBe(true)
    expect(line.detectedPackHint?.suggestedUnitsPerPack).toBe(10)
  })

  it('validates PackagingRule, LinkPackagingRule input/response, ScanBarcodeResponse with applied rule, and dismissPackHint', () => {
    const rule = PackagingRuleSchema.parse({
      id: 'rule-1',
      packBarcode: '7702057090001',
      targetBarcode: '7702057010001',
      alegraItemId: '0196b4d2-7a80-7b1a-9f3c-100000000099',
      unitsPerPack: 10,
      label: 'Caja x 10 sellos',
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
    })
    expect(rule.unitsPerPack).toBe(10)
    expect(rule.alegraItemId).toBe('0196b4d2-7a80-7b1a-9f3c-100000000099')

    expect(
      PackagingRuleSchema.safeParse({ ...rule, unitsPerPack: 1 }).success,
    ).toBe(false)

    const linkInput = LinkPackagingRuleInputSchema.parse({
      targetBarcode: '  7702057010001  ',
      unitsPerPack: 12,
      label: '  Display x 12 sobres  ',
    })
    expect(linkInput.targetBarcode).toBe('7702057010001')
    expect(linkInput.unitsPerPack).toBe(12)
    expect(linkInput.label).toBe('Display x 12 sobres')

    expect(
      LinkPackagingRuleInputSchema.safeParse({ unitsPerPack: 1 }).success,
    ).toBe(false)

    const sameCodeInput = LinkPackagingRuleInputSchema.parse({
      unitsPerPack: 6,
    })
    expect(sameCodeInput.targetBarcode).toBeUndefined()

    const lineWithRule = IntakeLineSchema.parse({
      id: 'line-pack',
      sessionId: 'session-1',
      barcode: '7702057010001',
      origin: 'local_draft',
      alegraItemId: null,
      alegraLookupStatus: 'no_match',
      alegraLookupError: null,
      webEnrichStatus: 'pending',
      scannedQuantity: 20,
      syncedQuantity: 0,
      draftName: null,
      draftPresentation: null,
      draftDescription: null,
      draftSalePrice: null,
      draftUnitCost: null,
      draftTaxId: null,
      taxSource: null,
      alegraSnapshotJson: null,
      webSuggestionJson: null,
      hasMetadataWarning: false,
      approvedChanges: false,
      detectedPackHintJson: null,
      packagingRuleId: rule.id,
      packagingRule: rule,
      packScanCount: 2,
      syncStatus: 'pending',
      syncError: null,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:01:00.000Z',
    })
    expect(lineWithRule.packagingRule?.packBarcode).toBe('7702057090001')

    const scanRes = ScanBarcodeResponseSchema.parse({
      line: lineWithRule,
      isNew: false,
      appliedPackagingRule: rule,
      addedUnits: 10,
    })
    expect(scanRes.appliedPackagingRule?.id).toBe('rule-1')
    expect(scanRes.addedUnits).toBe(10)

    const linkRes = LinkPackagingRuleResponseSchema.parse({
      rule,
      line: lineWithRule,
      mergedIntoExistingLine: true,
      removedLineId: 'line-old-box',
    })
    expect(linkRes.mergedIntoExistingLine).toBe(true)
    expect(linkRes.removedLineId).toBe('line-old-box')

    const listRes = PackagingRuleListResponseSchema.parse({ rules: [rule] })
    expect(listRes.rules).toHaveLength(1)

    const dismissPatch = UpdateIntakeLineSchema.parse({ dismissPackHint: true })
    expect(dismissPatch.dismissPackHint).toBe(true)
  })

  it('validates SupplierInvoiceSchema, ConfirmInvoiceLineMatchInputSchema, and SupplierSkuMappingSchema', () => {
    expect(SupplierInvoiceSourceTypeSchema.options).toEqual(['xml', 'zip', 'pdf', 'image'])
    expect(InvoiceLineMatchTypeSchema.options).toEqual([
      'unmatched',
      'exact',
      'mapped',
      'suggested',
      'confirmed',
    ])
    expect(InvoiceReconciliationStatusSchema.options).toEqual([
      'matched',
      'shortage',
      'excess',
      'unmatched_invoice',
      'unmatched_scan',
    ])
    expect(ApiErrorCodeSchema.options).toContain('AI_PROVIDER_REQUIRED')

    const confirmInput = ConfirmInvoiceLineMatchInputSchema.parse({
      intakeLineId: 'line-1',
    })
    expect(confirmInput.rememberMapping).toBe(true)

    const invoice = SupplierInvoiceSchema.parse({
      id: 'inv-1',
      sessionId: 'sess-1',
      sourceType: 'xml',
      fileName: 'fe-001.xml',
      supplierId: '800197268',
      supplierName: 'COOPIDROGAS SAS',
      invoiceNumber: 'FE-001',
      issueDate: '2026-12-05',
      lines: [
        {
          id: 'inv-line-1',
          invoiceId: 'inv-1',
          lineNumber: '1',
          supplierSku: 'SKU-1',
          gtin: '7702057010001',
          description: 'Acetaminofén 500mg',
          invoicedQuantity: 2,
          unitCost: 18000,
          taxPercent: 0,
          matchedIntakeLineId: 'line-1',
          matchType: 'exact',
          proratedUnitCost: 1800,
          appliedUnitsPerPack: 10,
          reconciliationStatus: 'matched',
          scannedComparableQuantity: 2,
          quantityDifference: 0,
        },
      ],
      reconciliation: {
        totalInvoiceLines: 1,
        matchedCount: 1,
        discrepancyCount: 0,
        unmatchedInvoiceLinesCount: 0,
        hasDiscrepancies: false,
      },
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
    })
    expect(invoice.lines[0]?.proratedUnitCost).toBe(1800)

    const mapping = SupplierSkuMappingSchema.parse({
      id: 'map-1',
      supplierId: '800197268',
      supplierSku: 'SKU-1',
      barcode: '7702057090001',
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
    })
    expect(mapping.barcode).toBe('7702057090001')
  })

  it('validates AI assistant schemas, IntakeLine.aiTaxSuggestion, confirmAiTaxSuggestion, and AlegraStatusResponse.llmModels', () => {
    const routing = AiModelRoutingSchema.parse({
      fast: 'gemini-2.5-flash-lite',
      reasoning: 'gemini-2.5-flash',
      vision: 'gemini-2.5-pro',
    })
    expect(routing.vision).toBe('gemini-2.5-pro')

    const taxSuggestion = AiTaxSuggestionSchema.parse({
      taxPercent: 0,
      alegraTaxId: 10,
      rationale: 'Medicamento de uso humano excluido de IVA según Estatuto Tributario Art. 424',
      confidence: 'high',
      modelUsed: 'gemini-2.5-flash',
      confirmed: false,
    })
    expect(taxSuggestion.alegraTaxId).toBe('10')
    expect(taxSuggestion.confirmed).toBe(false)
    expect(
      AiTaxSuggestionSchema.safeParse({ ...taxSuggestion, taxPercent: 12 }).success,
    ).toBe(false)

    const normalizedWeb = AiNormalizedWebSuggestionSchema.parse({
      title: 'Dolex Gripa Tabletas Recubiertas',
      presentation: 'Caja x 12 sobres',
      description: 'Analgésico antigripal para síntomas del resfriado común',
      detectedPackHint: {
        isPack: true,
        suggestedUnitsPerPack: 12,
        matchedPhrase: 'caja x 12 sobres',
        rawTitle: 'DOLEX GRIPA CAJA X 12 SOBRES',
      },
    })
    expect(normalizedWeb.detectedPackHint?.suggestedUnitsPerPack).toBe(12)

    const extractedInvoice = AiExtractedInvoiceSchema.parse({
      supplierId: '800197268',
      supplierName: 'DISTRIBUIDORA SAN MIGUEL SAS',
      invoiceNumber: 'FV-4501',
      issueDate: '2026-12-05',
      lines: [
        {
          lineNumber: '1',
          supplierSku: 'DIST-001',
          gtin: '7702057010001',
          description: 'Acetaminofén 500mg Caja x 10',
          invoicedQuantity: '2',
          unitCost: '18500',
          taxPercent: '0',
        },
      ],
    })
    expect(extractedInvoice.lines[0]?.unitCost).toBe(18500)
    expect(extractedInvoice.lines[0]?.taxPercent).toBe(0)

    const line = IntakeLineSchema.parse({
      id: 'line-ai-1',
      sessionId: 'sess-1',
      barcode: '7702057010001',
      origin: 'local_draft',
      alegraItemId: null,
      alegraLookupStatus: 'no_match',
      alegraLookupError: null,
      webEnrichStatus: 'ready',
      scannedQuantity: 1,
      syncedQuantity: 0,
      draftName: 'Acetaminofén 500mg',
      draftPresentation: 'Caja x 10 tabletas',
      draftDescription: null,
      draftSalePrice: 6500,
      draftUnitCost: null,
      draftTaxId: '10',
      taxSource: 'ai_suggested',
      aiTaxSuggestion: taxSuggestion,
      alegraSnapshotJson: null,
      webSuggestionJson: null,
      hasMetadataWarning: false,
      approvedChanges: false,
      detectedPackHintJson: null,
      packagingRuleId: null,
      packScanCount: 0,
      syncStatus: 'pending',
      syncError: null,
      createdAt: '2026-12-05T12:00:00.000Z',
      updatedAt: '2026-12-05T12:00:00.000Z',
    })
    expect(line.aiTaxSuggestion?.taxPercent).toBe(0)
    expect(line.aiTaxSuggestion?.confirmed).toBe(false)

    const confirmPatch = UpdateIntakeLineSchema.parse({
      confirmAiTaxSuggestion: true,
    })
    expect(confirmPatch.confirmAiTaxSuggestion).toBe(true)

    const statusWithModels = AlegraStatusResponseSchema.parse({
      connected: true,
      configured: true,
      companyName: 'Droguería y Papelería San Miguel',
      companyId: '1001',
      error: null,
      searchProvider: 'none',
      searchConfigured: false,
      llmProvider: 'gemini',
      llmConfigured: true,
      llmModels: routing,
    })
    expect(statusWithModels.llmModels?.reasoning).toBe('gemini-2.5-flash')
  })
})
