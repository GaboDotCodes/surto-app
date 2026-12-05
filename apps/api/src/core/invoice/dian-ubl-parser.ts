import { XMLParser, XMLValidator } from 'fast-xml-parser'
import { strFromU8, unzipSync } from 'fflate'
import type { SupplierInvoiceSourceType } from '@surto/shared'
import { ApiError } from '../http/error-handler.js'

export interface ParsedDianInvoiceLine {
  lineNumber: string | null
  supplierSku: string | null
  gtin: string | null
  description: string
  invoicedQuantity: number
  unitCost: number
  taxPercent: number
}

export interface ParsedDianInvoice {
  sourceType: Extract<SupplierInvoiceSourceType, 'xml' | 'zip'>
  supplierId: string | null
  supplierName: string | null
  invoiceNumber: string | null
  issueDate: string | null
  lines: ParsedDianInvoiceLine[]
}

const xmlParser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
})

function asArray<T>(value: T | T[] | null | undefined): T[] {
  if (value == null) return []
  return Array.isArray(value) ? value : [value]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return null
}

function extractText(value: unknown): string | null {
  if (value == null) return null
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const text = extractText(entry)
      if (text) return text
    }
    return null
  }
  const obj = asRecord(value)
  if (obj && '#text' in obj) {
    return extractText(obj['#text'])
  }
  return null
}

function parseNumeric(value: unknown): number | null {
  const text = extractText(value)
  if (!text) return null
  const normalized = text.replace(/\s+/g, '').replace(',', '.')
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : null
}

function stripUtf8Bom(raw: string): string {
  return raw.replace(/^\uFEFF/, '').trim()
}

function isZipBuffer(fileName: string, buffer: Uint8Array): boolean {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.zip')) return true
  return (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  )
}

function scoreXmlCandidate(xmlText: string): number {
  const sample = xmlText.slice(0, 4000)
  if (/<(?:\w+:)?Invoice[\s>]/i.test(sample)) return 3
  if (/<(?:\w+:)?AttachedDocument[\s>]/i.test(sample)) return 2
  return 1
}

function extractXmlFromZip(buffer: Uint8Array): string {
  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(buffer)
  } catch {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'El archivo ZIP está corrupto o no se pudo descomprimir',
    )
  }

  const xmlCandidates: Array<{ name: string; content: string; score: number }> = []

  for (const [entryPath, data] of Object.entries(entries)) {
    if (!data || data.length === 0) continue
    const baseName = entryPath.split('/').pop() ?? ''
    if (!baseName || baseName.startsWith('.') || entryPath.includes('__MACOSX/')) continue
    if (!baseName.toLowerCase().endsWith('.xml')) continue

    const content = stripUtf8Bom(strFromU8(data))
    if (!content) continue
    xmlCandidates.push({
      name: entryPath,
      content,
      score: scoreXmlCandidate(content),
    })
  }

  if (xmlCandidates.length === 0) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'El archivo ZIP no contiene ningún archivo XML de Factura de Proveedor DIAN',
    )
  }

  xmlCandidates.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
  return xmlCandidates[0]!.content
}

function parseValidatedXmlObject(rawXml: string, errorMessage: string): Record<string, unknown> {
  const xml = stripUtf8Bom(rawXml)
  if (!xml) {
    throw new ApiError(400, 'VALIDATION_ERROR', errorMessage)
  }

  const validation = XMLValidator.validate(xml)
  if (validation !== true) {
    throw new ApiError(400, 'VALIDATION_ERROR', errorMessage)
  }

  try {
    const parsed = xmlParser.parse(xml) as unknown
    const root = asRecord(parsed)
    if (!root) {
      throw new ApiError(400, 'VALIDATION_ERROR', errorMessage)
    }
    return root
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(400, 'VALIDATION_ERROR', errorMessage)
  }
}

function extractSupplierMetadata(
  invoiceNode: Record<string, unknown>,
  attachedDocNode: Record<string, unknown> | null,
): { supplierId: string | null; supplierName: string | null } {
  const supplierPartyContainer = asRecord(invoiceNode.AccountingSupplierParty)
  const party =
    asRecord(supplierPartyContainer?.Party) ?? asRecord(attachedDocNode?.SenderParty)

  if (!party) {
    return { supplierId: null, supplierName: null }
  }

  const taxSchemes = asArray(party.PartyTaxScheme).map(asRecord).filter(Boolean) as Record<
    string,
    unknown
  >[]
  const partyIds = asArray(party.PartyIdentification).map(asRecord).filter(Boolean) as Record<
    string,
    unknown
  >[]
  const partyNames = asArray(party.PartyName).map(asRecord).filter(Boolean) as Record<
    string,
    unknown
  >[]
  const legalEntities = asArray(party.PartyLegalEntity).map(asRecord).filter(Boolean) as Record<
    string,
    unknown
  >[]

  let supplierId: string | null = null
  for (const scheme of taxSchemes) {
    const companyId = extractText(scheme.CompanyID)
    if (companyId) {
      supplierId = companyId
      break
    }
  }
  if (!supplierId) {
    for (const ident of partyIds) {
      const id = extractText(ident.ID)
      if (id) {
        supplierId = id
        break
      }
    }
  }

  let supplierName: string | null = null
  for (const scheme of taxSchemes) {
    const regName = extractText(scheme.RegistrationName)
    if (regName) {
      supplierName = regName
      break
    }
  }
  if (!supplierName) {
    for (const nameNode of partyNames) {
      const name = extractText(nameNode.Name)
      if (name) {
        supplierName = name
        break
      }
    }
  }
  if (!supplierName) {
    for (const legal of legalEntities) {
      const regName = extractText(legal.RegistrationName)
      if (regName) {
        supplierName = regName
        break
      }
    }
  }

  return { supplierId, supplierName }
}

function extractLineTaxPercent(lineNode: Record<string, unknown>): number {
  const taxTotals = asArray(lineNode.TaxTotal).map(asRecord).filter(Boolean) as Record<
    string,
    unknown
  >[]

  let fallbackPercent: number | null = null

  for (const taxTotal of taxTotals) {
    const subtotals = asArray(taxTotal.TaxSubtotal).map(asRecord).filter(Boolean) as Record<
      string,
      unknown
    >[]
    for (const subtotal of subtotals) {
      const category = asRecord(subtotal.TaxCategory)
      if (!category) continue
      const percent = parseNumeric(category.Percent)
      if (percent === null || percent < 0) continue

      const scheme = asRecord(category.TaxScheme)
      const schemeId = extractText(scheme?.ID)
      const schemeName = extractText(scheme?.Name)?.toUpperCase() ?? ''

      if (schemeId === '01' || schemeName.includes('IVA')) {
        return Number(percent.toFixed(2))
      }
      if (fallbackPercent === null) {
        fallbackPercent = Number(percent.toFixed(2))
      }
    }
  }

  return fallbackPercent ?? 0
}

function extractInvoiceLines(invoiceNode: Record<string, unknown>): ParsedDianInvoiceLine[] {
  const rawLines = asArray(invoiceNode.InvoiceLine).map(asRecord).filter(Boolean) as Record<
    string,
    unknown
  >[]

  if (rawLines.length === 0) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'La Factura de Proveedor XML UBL 2.1 no contiene Líneas de Factura (cac:InvoiceLine)',
    )
  }

  return rawLines.map((lineNode, index) => {
    const lineNumber = extractText(lineNode.ID) ?? String(index + 1)
    const invoicedQuantityRaw = parseNumeric(lineNode.InvoicedQuantity)
    const invoicedQuantity =
      invoicedQuantityRaw !== null && invoicedQuantityRaw >= 0 ? invoicedQuantityRaw : 0

    const itemNode = asRecord(lineNode.Item)
    const descriptions = asArray(itemNode?.Description)
      .map(extractText)
      .filter((entry): entry is string => Boolean(entry))
    const itemName = extractText(itemNode?.Name)
    const description = descriptions.join(' ') || itemName || `Línea de Factura #${lineNumber}`

    const sellerIdent = asRecord(itemNode?.SellersItemIdentification)
    const standardIdent = asRecord(itemNode?.StandardItemIdentification)
    const supplierSku = extractText(sellerIdent?.ID)
    const gtin = extractText(standardIdent?.ID)

    const priceNode = asRecord(lineNode.Price)
    const priceAmount = parseNumeric(priceNode?.PriceAmount)
    const baseQty = parseNumeric(priceNode?.BaseQuantity)
    const lineExtensionAmount = parseNumeric(lineNode.LineExtensionAmount)

    let unitCost = 0
    if (priceAmount !== null && priceAmount >= 0) {
      const divisor = baseQty !== null && baseQty > 0 ? baseQty : 1
      unitCost = Number((priceAmount / divisor).toFixed(2))
    } else if (lineExtensionAmount !== null && lineExtensionAmount >= 0 && invoicedQuantity > 0) {
      unitCost = Number((lineExtensionAmount / invoicedQuantity).toFixed(2))
    }

    const taxPercent = extractLineTaxPercent(lineNode)

    return {
      lineNumber,
      supplierSku,
      gtin,
      description,
      invoicedQuantity,
      unitCost,
      taxPercent,
    }
  })
}

export function parseDianInvoiceXml(
  rawXml: string,
  sourceType: Extract<SupplierInvoiceSourceType, 'xml' | 'zip'> = 'xml',
): ParsedDianInvoice {
  const root = parseValidatedXmlObject(
    rawXml,
    'El archivo XML está mal formado o no se pudo leer como XML válido',
  )

  let invoiceNode = asRecord(root.Invoice)
  let attachedDocNode: Record<string, unknown> | null = null

  if (!invoiceNode && root.AttachedDocument) {
    attachedDocNode = asRecord(root.AttachedDocument)
    const attachment = asRecord(attachedDocNode?.Attachment)
    const externalRef = asRecord(attachment?.ExternalReference)
    const embeddedXml = extractText(externalRef?.Description)

    if (!embeddedXml) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'El <AttachedDocument> DIAN no contiene el XML interno de <Invoice> en cac:Attachment/cac:ExternalReference/cbc:Description',
      )
    }

    const innerRoot = parseValidatedXmlObject(
      embeddedXml,
      'El XML interno del <AttachedDocument> DIAN está mal formado',
    )
    invoiceNode = asRecord(innerRoot.Invoice)
  }

  if (!invoiceNode) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'El archivo XML no corresponde a una Factura de Proveedor UBL 2.1 DIAN (<Invoice> o <AttachedDocument>)',
    )
  }

  const invoiceNumber = extractText(invoiceNode.ID) ?? extractText(attachedDocNode?.ID)
  const issueDate = extractText(invoiceNode.IssueDate) ?? extractText(attachedDocNode?.IssueDate)
  const { supplierId, supplierName } = extractSupplierMetadata(invoiceNode, attachedDocNode)
  const lines = extractInvoiceLines(invoiceNode)

  return {
    sourceType,
    supplierId,
    supplierName,
    invoiceNumber,
    issueDate,
    lines,
  }
}

export function parseDianInvoiceFile(fileName: string, buffer: Uint8Array): ParsedDianInvoice {
  if (isZipBuffer(fileName, buffer)) {
    const innerXml = extractXmlFromZip(buffer)
    return parseDianInvoiceXml(innerXml, 'zip')
  }

  const xmlText = strFromU8(buffer)
  return parseDianInvoiceXml(xmlText, 'xml')
}
