import { supabase } from '../lib/supabase';
import { generateSaleCode, calculateCommission, validateCPE, validateCUI } from '../lib/utils-crm';
import { processFilesForUpload } from '../lib/imageCompression';

function buildCustomFields(saleData) {
  const customFields = { ...(saleData.custom_fields || {}) };

  // For scopes with maps_to_column system fields, also store in custom_fields
  // so getSaleQuantity can find them there
  if (saleData.scope === 'mobilidade_eletrica') {
    if (saleData.ev_outlet_count != null) customFields.ev_outlet_count = parseInt(saleData.ev_outlet_count) || 0;
    if (saleData.ev_monthly_fee != null) customFields.ev_monthly_fee = saleData.ev_monthly_fee;
    if (saleData.ev_margin != null) customFields.ev_margin = saleData.ev_margin;
    if (saleData.ev_fidelization_months != null) customFields.ev_fidelization_months = parseInt(saleData.ev_fidelization_months) || 0;
  }

  return customFields;
}

export const salesService = {
  async getAll(statusFilter = null, includeOperator = false) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { data: currentUser } = await supabase
      .from('users')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();

    if (!currentUser) throw new Error('User not found');

    const selectFields = includeOperator
      ? '*, operator:operators!sales_operator_id_fkey(id, name)'
      : '*';

    const buildQuery = () => {
      let q = supabase
        .from('sales')
        .select(selectFields)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false });

      if (currentUser.role === 'partner') {
        q = q.eq('partner_id', partnerId);
      } else if (currentUser.role === 'partner_commercial') {
        q = q.eq('created_by_user_id', user.id);
      }

      if (statusFilter) {
        q = q.eq('status', statusFilter);
      }
      return q;
    };

    let partnerId = null;
    if (currentUser.role === 'partner') {
      const { data: partner } = await supabase
        .from('partners')
        .select('id')
        .eq('user_id', user.id)
        .maybeSingle();
      if (!partner) return [];
      partnerId = partner.id;
    }

    const PAGE_SIZE = 1000;
    const all = [];
    let from = 0;
    while (true) {
      const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      if (!data || data.length === 0) break;
      all.push(...data);
      if (data.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }

    return all;
  },

  async getPaginated({ page = 1, pageSize = 25, status, partnerId, operatorId, scope, dateFrom, dateTo, searchQuery, viewMode, sortField = 'date', sortDirection = 'desc', chargebackFilter = 'all', paidPartnerFilter = 'all', paidOperatorFilter = 'all' } = {}) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { data: currentUser } = await supabase
      .from('users')
      .select('id, role')
      .eq('id', user.id)
      .maybeSingle();

    if (!currentUser) throw new Error('User not found');

    let currentPartnerId = null;
    if (currentUser.role === 'partner') {
      const { data: partner } = await supabase
        .from('partners')
        .select('id')
        .eq('user_id', user.id)
        .maybeSingle();
      if (!partner) return { data: [], totalCount: 0 };
      currentPartnerId = partner.id;
    }

    // Select only columns needed for the list view — exclude heavy JSONB fields
    const listColumns = [
      'id', 'sale_code', 'date', 'partner_id', 'partner_name', 'created_by_user_id',
      'operator_id', 'operator_name', 'scope', 'client_type', 'client_name', 'client_nif',
      'client_contact', 'client_email', 'status', 'request_number', 'monthly_value',
      'calculated_commission', 'manual_commission', 'paid_to_operator', 'payment_date',
      'has_chargeback', 'chargeback_id', 'chargeback_status', 'paid_in_report_id',
      'pending_validation', 'internal_treatment', 'created_at', 'updated_at',
      'sale_type', 'energy_sale_type', 'is_multipoint', 'service_type', 'technology',
      'has_direct_debit', 'has_electronic_invoice', 'activation_date', 'activation_type',
      'cpe', 'cui', 'power', 'tier', 'entry_type', 'campaign', 'campaign_gas',
      'additional_services', 'observations', 'parent_sale_id', 'is_mirror_copy',
      'ev_outlet_count', 'ev_monthly_fee', 'ev_margin', 'ev_fidelization_months',
      'mobile_count', 'has_tv', 'has_net', 'has_lr', 'fix_ported', 'fix_number',
      'fix_operator', 'fix_cvp', 'retention_percentage', 'retention_value',
      'retention_months', 'retention_end_date', 'retention_paid', 'electricity_paid',
      'gas_paid', 'electricity_activation_date', 'gas_activation_date',
      'paid_to_partner', 'paid_to_partner_at',
      'notes'
    ].join(', ');

    const buildQuery = (countMode = false) => {
      let q = supabase
        .from('sales')
        .select(countMode ? 'id' : listColumns, { count: countMode ? 'exact' : undefined });

      // Role-based scoping
      if (currentUser.role === 'partner') {
        q = q.eq('partner_id', currentPartnerId);
      } else if (currentUser.role === 'partner_commercial') {
        q = q.eq('created_by_user_id', user.id);
      }

      // View mode filtering (mirrors Sales.jsx client-side logic)
      if (viewMode === 'proposals') {
        q = q.eq('status', 'Em proposta');
      } else if (viewMode === 'validation') {
        q = q.eq('pending_validation', true);
      } else if (viewMode === 'treatment') {
        q = q.eq('internal_treatment', true);
      } else {
        // Default "sales" view: exclude proposals, validation, treatment
        q = q.neq('status', 'Em proposta')
          .neq('pending_validation', true)
          .neq('internal_treatment', true);
      }

      // Status filter
      if (status && status !== 'all') {
        q = q.eq('status', status);
      }

      // Partner filter
      if (partnerId && partnerId !== 'all') {
        q = q.eq('partner_id', partnerId);
      }

      // Operator filter
      if (operatorId && operatorId !== 'all') {
        q = q.eq('operator_id', operatorId);
      }

      // Scope filter
      if (scope && scope !== 'all') {
        q = q.eq('scope', scope);
      }

      // Date range
      if (dateFrom) {
        q = q.gte('date', dateFrom);
      }
      if (dateTo) {
        q = q.lte('date', dateTo);
      }

      // Search query — use ilike on key text fields via OR
      if (searchQuery && searchQuery.trim()) {
        const term = searchQuery.trim();
        q = q.or(
          `sale_code.ilike.%${term}%,client_name.ilike.%${term}%,client_nif.ilike.%${term}%,client_contact.ilike.%${term}%,client_email.ilike.%${term}%,cpe.ilike.%${term}%,cui.ilike.%${term}%,request_number.ilike.%${term}%`
        );
      }

      // Chargeback filter
      if (chargebackFilter === 'yes') {
        q = q.eq('has_chargeback', true);
      } else if (chargebackFilter === 'no') {
        q = q.eq('has_chargeback', false);
      } else if (chargebackFilter === 'pending') {
        q = q.eq('chargeback_status', 'pending');
      } else if (chargebackFilter === 'settled') {
        q = q.eq('chargeback_status', 'settled');
      }

      // Paid operator filter
      if (paidOperatorFilter === 'yes') {
        q = q.eq('paid_to_operator', true);
      } else if (paidOperatorFilter === 'no') {
        q = q.eq('paid_to_operator', false);
      }

      // Paid partner filter
      if (paidPartnerFilter === 'yes') {
        q = q.not('paid_in_report_id', 'is', null);
      } else if (paidPartnerFilter === 'no') {
        q = q.or('paid_in_report_id.is.null,paid_to_partner.eq.false');
      }

      return q;
    };

    // Get count first
    const { count, error: countError } = await buildQuery(true);
    if (countError) throw countError;

    const totalCount = count || 0;

    if (totalCount === 0) {
      return { data: [], totalCount: 0 };
    }

    // Get data with pagination and sorting
    const validSortFields = ['date', 'created_at', 'sale_code', 'client_name', 'status', 'monthly_value', 'calculated_commission', 'partner_name', 'operator_name', 'scope', 'updated_at'];
    const safeSortField = validSortFields.includes(sortField) ? sortField : 'date';

    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const { data, error } = await buildQuery(false)
      .order(safeSortField, { ascending: sortDirection === 'asc' })
      .order('created_at', { ascending: sortDirection === 'asc' })
      .range(from, to);

    if (error) throw error;

    return { data: data || [], totalCount };
  },

  async getForCommissionReport(partnerId, operatorId = null) {
    const reportColumns = [
      'id', 'sale_code', 'date', 'partner_id', 'operator_id', 'operator_name',
      'scope', 'client_name', 'client_nif', 'client_contact', 'client_email',
      'status', 'request_number', 'monthly_value', 'calculated_commission',
      'manual_commission', 'paid_to_operator', 'payment_date', 'has_direct_debit',
      'has_electronic_invoice', 'direct_debit_value', 'electronic_invoice_value',
      'retention_value', 'retention_percentage', 'retention_months',
      'retention_end_date', 'retention_paid', 'paid_in_report_id',
      'paid_to_partner', 'has_chargeback', 'chargeback_id', 'chargeback_status', 'activation_date',
      'cpe', 'cui', 'power', 'tier', 'entry_type', 'observations',
      'service_type', 'energy_sale_type', 'sale_type', 'is_multipoint',
      'cancelled_at', 'created_at'
    ].join(', ');

    const buildActiveQuery = () => {
      let q = supabase
        .from('sales')
        .select(reportColumns)
        .eq('partner_id', partnerId)
        .eq('status', 'Ativo')
        .eq('paid_to_operator', true);
      if (operatorId && operatorId !== 'all') {
        q = q.eq('operator_id', operatorId);
      }
      return q;
    };

    const buildCancelledQuery = () => {
      let q = supabase
        .from('sales')
        .select(reportColumns)
        .eq('partner_id', partnerId)
        .in('status', ['Cancelado', 'Anulado', 'Recusado']);
      if (operatorId && operatorId !== 'all') {
        q = q.eq('operator_id', operatorId);
      }
      return q;
    };

    const PAGE_SIZE = 1000;
    const fetchAll = async (buildQuery) => {
      const all = [];
      let from = 0;
      while (true) {
        const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        all.push(...data);
        if (data.length < PAGE_SIZE) break;
        from += PAGE_SIZE;
      }
      return all;
    };

    const [activePaid, cancelled] = await Promise.all([
      fetchAll(buildActiveQuery),
      fetchAll(buildCancelledQuery)
    ]);

    return { activePaid, cancelled };
  },

  async getPaidSalesForReport(operatorId = null) {
    const reportColumns = [
      'id', 'sale_code', 'date', 'partner_id', 'operator_id', 'operator_name',
      'scope', 'client_name', 'client_nif', 'status', 'request_number',
      'monthly_value', 'calculated_commission', 'manual_commission',
      'paid_to_operator', 'payment_date', 'activation_date', 'cpe', 'cui',
      'paid_in_report_id', 'paid_to_partner', 'has_direct_debit', 'has_electronic_invoice',
      'direct_debit_value', 'electronic_invoice_value', 'retention_value',
      'has_chargeback', 'chargeback_status', 'observations', 'service_type',
      'energy_sale_type', 'sale_type', 'is_multipoint', 'cancelled_at',
      'created_at'
    ].join(', ');

    const buildQuery = () => {
      let q = supabase
        .from('sales')
        .select(reportColumns)
        .eq('paid_to_operator', true);
      if (operatorId && operatorId !== 'all') {
        q = q.eq('operator_id', operatorId);
      }
      return q;
    };

    const PAGE_SIZE = 1000;
    const all = [];
    let from = 0;
    while (true) {
      const { data, error } = await buildQuery().range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      if (!data || data.length === 0) break;
      all.push(...data);
      if (data.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return all;
  },

  async getById(id) {
    const { data, error } = await supabase
      .from('sales')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new Error('Sale not found');

    if (data.sale_type === 'multiponto' || data.sale_type === 'multilocal') {
      const { data: points } = await supabase
        .from('sales_energy_points')
        .select('point_type, point_code, power_kva, tier, energy_type, inst_street, inst_postal_code, inst_locality, installation_address, billing_address, entry_type, voltage_type, additional_services, activation_status, activation_date')
        .eq('sale_id', id)
        .order('created_at', { ascending: true });
      data.energy_points = points || [];
    }

    return data;
  },

  async checkWarningsAndCreateSale(saleData, files = []) {
    const todayStr = new Date().toLocaleDateString('sv-SE');
    if (saleData.date > todayStr) {
      throw new Error('Cannot create sales with future dates');
    }

    const warnings = [];

    if (saleData.cpe && !validateCPE(saleData.cpe)) {
      warnings.push('CPE com formato inválido (esperado: PT seguido de 13 dígitos)');
    }
    if (saleData.cui && !validateCUI(saleData.cui)) {
      warnings.push('CUI com formato inválido (esperado: PT seguido de 16 dígitos e 2 letras)');
    }

    if (saleData.scope === 'telecomunicacoes' && saleData.requisition) {
      const { data: duplicateCheck } = await supabase
        .rpc('check_duplicate_requisition', {
          p_requisition: saleData.requisition,
          p_scope: 'telecomunicacoes',
          p_sale_id: null
        });

      if (duplicateCheck) {
        throw new Error('REQ_DUPLICATE|Número de requisição já existe no sistema');
      }
    }

    if (warnings.length > 0) {
      return { warnings };
    }

    return await this.create(saleData, files);
  },

  async uploadAttachments(saleId, files) {
    if (!files || files.length === 0) return [];

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('User not authenticated');

    const processedFiles = await processFilesForUpload(files);

    const attachments = [];
    const errors = [];

    for (const file of processedFiles) {
      const fileExt = file.name.split('.').pop();
      const timestamp = Date.now();
      const randomId = crypto.randomUUID();
      const fileName = `${saleId}_${timestamp}_${randomId}.${fileExt}`;
      const filePath = `${saleId}/${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from('sales-documents')
        .upload(filePath, file, {
          cacheControl: '3600',
          upsert: false
        });

      if (uploadError) {
        errors.push(`${file.name}: ${uploadError.message}`);
        continue;
      }

      attachments.push({
        id: randomId,
        filename: file.name,
        path: filePath,
        size: file.size,
        uploaded_at: new Date().toISOString(),
        uploaded_by: user.id
      });
    }

    if (errors.length > 0 && attachments.length === 0) {
      throw new Error(`Falha ao carregar anexos: ${errors.join('; ')}`);
    }

    if (errors.length > 0) {
      console.warn('Some attachments failed to upload:', errors);
    }

    return attachments;
  },

  async findPartnerByNameOrCode(nameOrCode) {
    const searchTerm = nameOrCode.trim();

    const { data: byCode } = await supabase
      .from('partners')
      .select('id, name, partner_code')
      .ilike('partner_code', searchTerm);

    if (byCode && byCode.length > 0) {
      return byCode[0];
    }

    const { data: byExactName } = await supabase
      .from('partners')
      .select('id, name, partner_code')
      .ilike('name', searchTerm);

    if (byExactName && byExactName.length > 0) {
      return byExactName[0];
    }

    const { data: byPartialName, error } = await supabase
      .from('partners')
      .select('id, name, partner_code')
      .ilike('name', `%${searchTerm}%`);

    if (error) throw error;

    if (!byPartialName || byPartialName.length === 0) {
      return null;
    }

    return byPartialName[0];
  },

  async findOperatorByName(name) {
    const searchTerm = name.trim();

    const { data: byExactName } = await supabase
      .from('operators')
      .select('id, name')
      .ilike('name', searchTerm);

    if (byExactName && byExactName.length > 0) {
      return byExactName[0];
    }

    const { data: byPartialName, error } = await supabase
      .from('operators')
      .select('id, name')
      .ilike('name', `%${searchTerm}%`);

    if (error) throw error;

    if (!byPartialName || byPartialName.length === 0) {
      return null;
    }

    return byPartialName[0];
  },

  async createSale(saleData, files = []) {
    let partnerId = saleData.partner_id;
    let operatorId = saleData.operator_id;

    if (partnerId && typeof partnerId === 'string' && isNaN(partnerId)) {
      const partner = await this.findPartnerByNameOrCode(partnerId);
      if (!partner) {
        const { data: unknownPartner } = await supabase
          .from('partners')
          .select('id')
          .eq('partner_code', 'DESCONHECIDO')
          .maybeSingle();

        if (!unknownPartner) {
          throw new Error(`Parceiro não encontrado: ${partnerId}`);
        }
        partnerId = unknownPartner.id;
      } else {
        partnerId = partner.id;
      }
    }

    if (operatorId && typeof operatorId === 'string' && isNaN(operatorId)) {
      const operator = await this.findOperatorByName(operatorId);
      if (!operator) {
        throw new Error(`Operadora não encontrada: ${operatorId}`);
      }
      operatorId = operator.id;
    }

    return await this.create({
      ...saleData,
      partner_id: partnerId,
      operator_id: operatorId
    }, files);
  },

  async create(saleData, files = []) {
    const todayStr = new Date().toLocaleDateString('sv-SE');
    if (saleData.date > todayStr) {
      throw new Error('Cannot create sales with future dates');
    }

    const isBulkImport = saleData.is_bulk_import === true;
    const opRequiresAttachment = saleData._operator_requires_attachment !== false;
    if (!isBulkImport && opRequiresAttachment && (!files || files.length === 0)) {
      throw new Error('E obrigatorio adicionar pelo menos 1 anexo para criar a venda.');
    }

    if (saleData.scope === 'telecomunicacoes' && saleData.requisition) {
      const { data: duplicateCheck } = await supabase
        .rpc('check_duplicate_requisition', {
          p_requisition: saleData.requisition,
          p_scope: 'telecomunicacoes',
          p_sale_id: null
        });

      if (duplicateCheck) {
        throw new Error('REQ_DUPLICATE|Número de requisição já existe no sistema');
      }
    }

    const { data: { user } } = await supabase.auth.getUser();
    const { data: currentUser } = await supabase
      .from('users')
      .select('role, is_commissioned, name')
      .eq('id', user.id)
      .maybeSingle();

    if (!currentUser) throw new Error('User not found');

    const actualPartnerId = saleData.partner_id || null;

    let saleCode;
    const multipointIndex = saleData._multipoint_index || null;
    const multipointBaseCode = saleData._multipoint_base_code || null;

    if (multipointIndex && multipointBaseCode) {
      saleCode = `${multipointBaseCode}_${multipointIndex}`;
      const { data: existing } = await supabase
        .from('sales')
        .select('id')
        .eq('sale_code', saleCode)
        .maybeSingle();
      if (existing) {
        saleCode = `${multipointBaseCode}_${multipointIndex}_${Date.now()}`;
      }
    } else if (multipointIndex === 1 || multipointIndex === null) {
      let retries = 0;
      const maxRetries = 5;

      while (retries < maxRetries) {
        const baseCode = await generateSaleCode(actualPartnerId, saleData.date, supabase);
        const codeToCheck = multipointIndex ? `${baseCode}_1` : baseCode;
        const { data: existing } = await supabase
          .from('sales')
          .select('id')
          .eq('sale_code', codeToCheck)
          .maybeSingle();

        if (!existing) {
          saleCode = codeToCheck;
          break;
        }

        retries++;
        if (retries >= maxRetries) {
          throw new Error('Failed to generate unique sale code after multiple attempts');
        }

        await new Promise(resolve => setTimeout(resolve, 100 * retries));
      }
    } else {
      let retries = 0;
      const maxRetries = 5;

      while (retries < maxRetries) {
        saleCode = await generateSaleCode(actualPartnerId, saleData.date, supabase);
        const { data: existing } = await supabase
          .from('sales')
          .select('id')
          .eq('sale_code', saleCode)
          .maybeSingle();

        if (!existing) break;

        retries++;
        if (retries >= maxRetries) {
          throw new Error('Failed to generate unique sale code after multiple attempts');
        }

        await new Promise(resolve => setTimeout(resolve, 100 * retries));
      }
    }

    const VALID_STATUSES = ['Em proposta', 'Pendente', 'Para registo', 'Registado', 'Ativo', 'Concluido', 'Cancelado', 'Recusado'];
    let status;
    if (saleData.is_bulk_import && saleData.status && VALID_STATUSES.includes(saleData.status)) {
      status = saleData.status;
    } else if (saleData.is_proposal) {
      status = 'Em proposta';
    } else {
      status = 'Para registo';
    }

    const { data: operator } = await supabase
      .from('operators')
      .select('*')
      .eq('id', saleData.operator_id)
      .maybeSingle();

    if (!operator) throw new Error('Operator not found');

    const commission = await calculateCommission(operator, {
      ...saleData,
      partner_id: actualPartnerId
    }, supabase);

    let partnerName = 'Unknown';
    if (actualPartnerId) {
      const { data: partner } = await supabase
        .from('partners')
        .select('name')
        .eq('id', actualPartnerId)
        .maybeSingle();
      partnerName = partner?.name || 'Unknown';
    }

    const saleId = crypto.randomUUID();

    const insertData = {
      id: saleId,
      sale_code: saleCode,
      date: saleData.date,
      partner_id: actualPartnerId,
      partner_name: partnerName,
      created_by_user_id: user.id,
      scope: saleData.scope,
      client_type: saleData.client_type,
      client_name: saleData.client_name,
      client_nif: saleData.client_nif,
      client_contact: saleData.client_contact,
      client_email: saleData.client_email || null,
      client_iban: saleData.client_iban || null,
      street: saleData.street || null,
      postal_code: saleData.postal_code || null,
      locality: saleData.locality || null,
      installation_address: saleData.installation_address || null,
      operator_id: saleData.operator_id,
      operator_name: operator.name,
      status,
      service_type: saleData.service_type || null,
      activation_type: saleData.activation_type || null,
      monthly_value: saleData.monthly_value || null,
      current_monthly_fee: saleData.current_monthly_fee || null,
      contracted_monthly_fee: saleData.contracted_monthly_fee || null,
      energy_sale_type: saleData.energy_sale_type || null,
      cpe: saleData.cpe?.toUpperCase() || null,
      power: saleData.power || null,
      tariff_schedule: saleData.tariff_schedule || null,
      campaign: saleData.campaign || null,
      entry_type: saleData.entry_type || null,
      cui: saleData.cui?.toUpperCase() || null,
      tier: saleData.tier || null,
      observations: saleData.observations || null,
      autoriza_documentos: saleData.autoriza_documentos || null,
      voltage_type: saleData.voltage_type || null,
      additional_services: saleData.additional_services || null,
      has_direct_debit: saleData.has_direct_debit || false,
      has_electronic_invoice: saleData.has_electronic_invoice || false,
      has_tv: saleData.has_tv || false,
      has_net: saleData.has_net || false,
      has_lr: saleData.has_lr || false,
      fix_ported: saleData.fix_ported || false,
      fix_number: saleData.fix_ported ? (saleData.fix_number || null) : null,
      fix_operator: saleData.fix_ported ? (saleData.fix_operator || null) : null,
      fix_cvp: saleData.fix_ported ? (saleData.fix_cvp || null) : null,
      mobile_count: (saleData.activation_type === 'M4' || saleData.activation_type === 'Movel') ? (parseInt(saleData.mobile_count) || 0) : 0,
      mobile_numbers: (saleData.activation_type === 'M4' || saleData.activation_type === 'Movel') ? (saleData.mobile_numbers || []) : [],
      tratar_oop: saleData.scope === 'telecomunicacoes' ? (saleData.tratar_oop || false) : false,
      calculated_commission: commission,
      attachments: [],
      is_bulk_import: saleData.is_bulk_import !== undefined ? saleData.is_bulk_import : true,
      sale_type: saleData.sale_type || 'normal',
      parent_sale_id: saleData.parent_sale_id || null,
      billing_address: saleData.billing_address || null,
      ev_outlet_count: saleData.ev_outlet_count ? parseInt(saleData.ev_outlet_count) : null,
      ev_monthly_fee: saleData.ev_monthly_fee ? parseFloat(saleData.ev_monthly_fee) : null,
      ev_margin: saleData.ev_margin ? parseFloat(saleData.ev_margin) : null,
      ev_fidelization_months: saleData.ev_fidelization_months ? parseInt(saleData.ev_fidelization_months) : null,
      activation_date: saleData.activation_date || null,
      paid_to_operator: saleData.paid_to_operator || false,
      payment_date: saleData.payment_date || null,
      custom_fields: buildCustomFields(saleData),
      pending_validation: saleData.pending_validation || false,
      validation_reason: saleData.validation_reason || null,
      internal_treatment: saleData.internal_treatment || false,
    };

    const { data, error } = await supabase
      .from('sales')
      .insert(insertData)
      .select()
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new Error('Sale created but not returned from database');

    const updateFields = {};

    if (files && files.length > 0) {
      const attachments = await this.uploadAttachments(saleId, files);
      if (attachments.length > 0) {
        updateFields.attachments = attachments;
        data.attachments = attachments;
      }
    }

    if (Object.keys(updateFields).length > 0) {
      await supabase
        .from('sales')
        .update(updateFields)
        .eq('id', saleId);
    }

    data._skip_trigger_email = true;
    data._was_bulk_import = isBulkImport;

    return data;
  },

  async update(id, updateData) {
    const { data: oldSale } = await supabase
      .from('sales')
      .select('status')
      .eq('id', id)
      .maybeSingle();

    if (!oldSale) throw new Error('Sale not found');

    const ADDRESS_FIELDS = ['street', 'postal_code', 'locality', 'installation_address', 'billing_address'];
    const BOOLEAN_FIELDS = ['paid_to_operator', 'has_direct_debit', 'has_electronic_invoice', 'has_tv', 'has_net', 'has_lr', 'fix_ported', 'is_gestor_own_sale', 'operator_validated', 'electricity_paid', 'gas_paid', 'is_partial_payment', 'retention_paid', 'is_multibanco', 'is_multipoint', 'tratar_oop', 'pending_validation', 'internal_treatment'];
    const OPTIONAL_FIELDS_WITH_CONSTRAINTS = ['energy_sale_type', 'refid_type', 'activation_type', 'service_type', 'power', 'entry_type', 'tier', 'cui', 'cpe', 'fix_number', 'fix_operator', 'fix_cvp', 'activated_at', 'cancelled_at', 'activation_date', 'refidelizacao_prazo', 'refidelizacao_unidade', 'ev_outlet_count', 'ev_monthly_fee', 'ev_margin', 'ev_fidelization_months', 'voltage_type', 'additional_services', 'validation_reason', 'oportunidade_number', 'tariff_schedule', 'campaign'];

    const updates = {};
    Object.keys(updateData).forEach(key => {
      const value = updateData[key];

      if (ADDRESS_FIELDS.includes(key)) {
        updates[key] = value === '' ? null : (value || null);
        return;
      }

      if (key === 'partner_id') {
        updates[key] = value === null || value === '' || value === 'admin_commissioned' ? null : value;
      } else if (key === 'custom_fields') {
        updates[key] = value && typeof value === 'object' ? value : {};
      } else if (BOOLEAN_FIELDS.includes(key)) {
        updates[key] = Boolean(value);
      } else if (key === 'mobile_count') {
        updates[key] = parseInt(value) || 0;
      } else if (key === 'mobile_numbers') {
        updates[key] = Array.isArray(value) ? value : [];
      } else if (key === 'manual_commission') {
        updates[key] = value === '' || value === null || value === undefined ? null : parseFloat(value);
      } else if (OPTIONAL_FIELDS_WITH_CONSTRAINTS.includes(key)) {
        updates[key] = value === '' || value === null || value === undefined ? null : value;
      } else if (key === 'observations') {
        updates[key] = value || null;
      } else if (value !== null && value !== undefined && value !== '') {
        updates[key] = value;
      }
    });

    const { data, error } = await supabase
      .from('sales')
      .update(updates)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new Error('Sale update failed');

    return data;
  },

  async getGroupSiblings(sale) {
    if (!sale || !sale.sale_type || sale.sale_type === 'normal') return [];
    const groupId = sale.parent_sale_id || sale.id;
    const { data, error } = await supabase
      .from('sales')
      .select('id')
      .or(`id.eq.${groupId},parent_sale_id.eq.${groupId}`);
    if (error) throw error;
    return (data || []).filter(s => s.id !== sale.id).map(s => s.id);
  },

  async addNote(saleId, content, attachments = []) {
    const { data: { user } } = await supabase.auth.getUser();
    const { data: currentUser } = await supabase
      .from('users')
      .select('name, role')
      .eq('id', user.id)
      .maybeSingle();

    if (!currentUser) throw new Error('User not found');

    const { data: sale } = await supabase
      .from('sales')
      .select('notes, sale_code')
      .eq('id', saleId)
      .maybeSingle();

    if (!sale) throw new Error('Sale not found');

    const note = {
      id: crypto.randomUUID(),
      content,
      author: currentUser.name,
      author_role: currentUser.role,
      created_at: new Date().toISOString(),
      attachments: attachments || []
    };

    const newNotes = [...(sale.notes || []), note];

    const { data, error } = await supabase
      .from('sales')
      .update({ notes: newNotes })
      .eq('id', saleId)
      .select()
      .maybeSingle();

    if (error) throw error;
    if (!data) throw new Error('Failed to add note to sale');

    return note;
  },

  async getAuditLogs(saleId) {
    const { data, error } = await supabase
      .from('sales_audit_log')
      .select('*')
      .eq('sale_id', saleId)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data || [];
  },

  async checkDuplicateRequisition(requisition, scope, saleId = null) {
    if (scope !== 'telecomunicacoes' || !requisition) {
      return false;
    }

    const { data, error } = await supabase
      .rpc('check_duplicate_requisition', {
        p_requisition: requisition,
        p_scope: scope,
        p_sale_id: saleId
      });

    if (error) throw error;
    return data || false;
  },

  async findRecentNifCpeDuplicates(nif, cpeList) {
    const cleanNif = (nif || '').toString().trim();
    const cleanCpes = (Array.isArray(cpeList) ? cpeList : [cpeList])
      .map(c => (c || '').toString().trim())
      .filter(Boolean);
    if (!cleanNif || cleanCpes.length === 0) return [];

    const cutoff = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

    const { data, error } = await supabase
      .from('sales')
      .select('id, sale_code, date, status, client_nif, cpe, created_at, operator:operators!sales_operator_id_fkey(name)')
      .eq('client_nif', cleanNif)
      .in('cpe', cleanCpes)
      .neq('status', 'Cancelado')
      .gte('created_at', cutoff)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data || [];
  },

  async validateCPECUI(cpe, cui) {
    const warnings = [];

    if (cpe) {
      const { data: isValidCPE } = await supabase
        .rpc('validate_cpe', { cpe_value: cpe });

      if (!isValidCPE) {
        warnings.push('CPE com formato inválido (esperado: PT seguido de 13 dígitos)');
      }
    }

    if (cui) {
      const { data: isValidCUI } = await supabase
        .rpc('validate_cui', { cui_value: cui });

      if (!isValidCUI) {
        warnings.push('CUI com formato inválido (esperado: PT seguido de 16 dígitos e 2 letras)');
      }
    }

    return warnings;
  },

  async uploadOperatorValidation(saleId, file) {
    if (!file) throw new Error('No file provided');

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('User not authenticated');

    const fileExt = file.name.split('.').pop();
    const fileName = `${saleId}_${Date.now()}.${fileExt}`;
    const filePath = `${saleId}/${fileName}`;

    const { error: uploadError } = await supabase.storage
      .from('operator-validations')
      .upload(filePath, file, {
        cacheControl: '3600',
        upsert: false
      });

    if (uploadError) throw uploadError;

    const { error: updateError } = await supabase
      .from('sales')
      .update({
        operator_doc_file: filePath,
        operator_doc_uploaded_at: new Date().toISOString(),
        operator_doc_uploaded_by: user.id,
        operator_validated: true,
        operator_validation_date: new Date().toISOString()
      })
      .eq('id', saleId);

    if (updateError) {
      await supabase.storage
        .from('operator-validations')
        .remove([filePath]);
      throw updateError;
    }

    return { filePath };
  },

  async downloadOperatorValidation(filePath) {
    if (!filePath) throw new Error('No file path provided');

    const { data, error } = await supabase.storage
      .from('operator-validations')
      .download(filePath);

    if (error) throw error;

    const url = window.URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url;
    link.download = filePath.split('/').pop();
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);

    return data;
  },

  async delete(id) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { data: currentUser } = await supabase
      .from('users')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    if (!currentUser || currentUser.role !== 'admin') {
      throw new Error('Only administrators can delete sales');
    }

    const { data: sale } = await supabase
      .from('sales')
      .select('operator_doc_file, attachments, notes')
      .eq('id', id)
      .maybeSingle();

    if (!sale) throw new Error('Sale not found');

    if (sale.operator_doc_file) {
      await supabase.storage
        .from('operator-validations')
        .remove([sale.operator_doc_file]);
    }

    const { data: folderFiles } = await supabase.storage
      .from('sales-documents')
      .list(id, { limit: 500 });

    if (folderFiles && folderFiles.length > 0) {
      const paths = folderFiles
        .filter(f => f.name !== '.emptyFolderPlaceholder')
        .map(f => `${id}/${f.name}`);
      if (paths.length > 0) {
        await supabase.storage
          .from('sales-documents')
          .remove(paths);
      }
    }

    const { error } = await supabase
      .from('sales')
      .delete()
      .eq('id', id);

    if (error) throw error;

    return { success: true };
  },

  async resendNewSaleEmail(saleId, overridePayload = {}, internal = false) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    if (!internal) {
      const { data: currentUser } = await supabase
        .from('users')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();

      if (!currentUser || !['admin', 'bo'].includes(currentUser.role)) {
        throw new Error('Only administrators and backoffice can resend emails');
      }
    }

    const { data: sale, error: saleError } = await supabase
      .from('sales')
      .select(`
        *,
        partner:partners!sales_partner_id_fkey(id, name, user_id, partner_type),
        operator:operators!sales_operator_id_fkey(id, name, notification_emails, notification_user_ids, email_fields, email_envio, email_envio_password, requires_additional_services)
      `)
      .eq('id', saleId)
      .maybeSingle();

    if (saleError || !sale) throw new Error('Sale not found');

    const effectiveSaleType = overridePayload.sale_type || sale.sale_type || 'normal';
    const isMultiSale = effectiveSaleType === 'multiponto' || effectiveSaleType === 'multilocal';
    const parentSaleIdForPoints = sale.parent_sale_id || saleId;

    let parentSale = sale;
    if (isMultiSale && sale.parent_sale_id) {
      const { data: pSale } = await supabase
        .from('sales')
        .select(`
          *,
          partner:partners!sales_partner_id_fkey(id, name, user_id, partner_type),
          operator:operators!sales_operator_id_fkey(id, name, notification_emails, notification_user_ids, email_fields, email_envio, email_envio_password, requires_additional_services)
        `)
        .eq('id', sale.parent_sale_id)
        .maybeSingle();
      if (pSale) parentSale = pSale;
    }

    const { data: attachmentsData } = await supabase
      .from('sales')
      .select('attachments')
      .eq('id', parentSaleIdForPoints)
      .maybeSingle();

    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

    const fromEmail = parentSale.operator?.email_envio ? `${parentSale.operator.email_envio}@mpgrupo.pt` : null;
    const fromSmtpPass = (parentSale.operator?.email_envio && parentSale.operator?.email_envio_password)
      ? parentSale.operator.email_envio_password
      : null;

    let energyPointsList = overridePayload.energy_points_list || null;

    if (isMultiSale && !energyPointsList) {
      const { data: points } = await supabase
        .from('sales_energy_points')
        .select('point_type, point_code, power_kva, tier, inst_street, inst_postal_code, inst_locality, installation_address, billing_address, energy_type, entry_type, voltage_type, additional_services, tariff_schedule, campaign, has_direct_debit, has_electronic_invoice')
        .eq('sale_id', parentSaleIdForPoints)
        .order('created_at', { ascending: true });

      if (points && points.length > 0) {
        energyPointsList = points.map(pt => ({
          point_type: pt.point_type,
          point_code: pt.point_code || '',
          power_kva: pt.power_kva || null,
          tier: pt.tier || null,
          inst_street: pt.inst_street || null,
          inst_postal_code: pt.inst_postal_code || null,
          inst_locality: pt.inst_locality || null,
          installation_address: pt.installation_address || null,
          billing_address: pt.billing_address || null,
          energy_type: pt.energy_type || null,
          entry_type: pt.entry_type || null,
          voltage_type: pt.voltage_type || null,
          additional_services: pt.additional_services || null,
          tariff_schedule: pt.tariff_schedule || null,
          campaign: pt.campaign || null,
          has_direct_debit: pt.has_direct_debit || false,
          has_electronic_invoice: pt.has_electronic_invoice || false,
        }));
      }
    }

    const basePayload = {
      sale_code: parentSale.sale_code,
      customer_name: parentSale.client_name,
      customer_nif: parentSale.client_nif || '',
      operator_name: parentSale.operator?.name || 'N/A',
      partner_name: parentSale.partner?.name || parentSale.partner_name || 'N/A',
      message: `Venda registada para ${parentSale.client_name}`,
      attachments: attachmentsData?.attachments || [],
      sale_id: parentSale.id,
      scope: parentSale.scope,
      client_contact: parentSale.client_contact,
      client_email: parentSale.client_email,
      client_iban: parentSale.client_iban,
      address: [parentSale.street, parentSale.postal_code, parentSale.locality].filter(Boolean).join(', '),
      installation_address: parentSale.installation_address,
      billing_address: parentSale.billing_address,
      ev_outlet_count: parentSale.ev_outlet_count,
      ev_monthly_fee: parentSale.ev_monthly_fee,
      ev_margin: parentSale.ev_margin,
      ev_fidelization_months: parentSale.ev_fidelization_months,
      entry_type: parentSale.entry_type,
      energy_sale_type: parentSale.energy_sale_type,
      cpe: parentSale.cpe,
      power: parentSale.power,
      cui: parentSale.cui,
      tier: parentSale.tier,
      autoriza_documentos: parentSale.autoriza_documentos,
      service_type: parentSale.service_type,
      activation_type: parentSale.activation_type,
      monthly_value: parentSale.monthly_value,
      current_monthly_fee: parentSale.current_monthly_fee,
      contracted_monthly_fee: parentSale.contracted_monthly_fee,
      has_tv: parentSale.has_tv,
      has_net: parentSale.has_net,
      has_lr: parentSale.has_lr,
      has_direct_debit: parentSale.has_direct_debit,
      has_electronic_invoice: parentSale.has_electronic_invoice,
      fix_ported: parentSale.fix_ported,
      fix_number: parentSale.fix_number,
      fix_operator: parentSale.fix_operator,
      fix_cvp: parentSale.fix_cvp,
      mobile_count: parentSale.mobile_count,
      mobile_numbers: parentSale.mobile_numbers,
      tratar_oop: parentSale.tratar_oop || false,
      observations: parentSale.observations,
      email_fields: parentSale.operator?.email_fields || null,
      voltage_type: parentSale.voltage_type,
      additional_services: parentSale.additional_services,
      operator_requires_additional_services: parentSale.operator?.requires_additional_services || false,
      campaign: parentSale.campaign,
      tariff_schedule: parentSale.tariff_schedule,
      from_email: fromEmail,
      from_smtp_user: fromEmail,
      from_smtp_pass: fromSmtpPass,
      sale_type: effectiveSaleType,
      ...(energyPointsList ? { energy_points_list: energyPointsList } : {}),
    };

    const sendEmail = async (extraPayload) => {
      const finalPayload = { ...basePayload, ...overridePayload, ...extraPayload };
      if (energyPointsList && !finalPayload.energy_points_list) {
        finalPayload.energy_points_list = energyPointsList;
      }
      const response = await fetch(`${supabaseUrl}/functions/v1/send-new-sale-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${supabaseAnonKey}`,
        },
        body: JSON.stringify(finalPayload),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || 'Failed to send email');
      }
      return response.json();
    };

    const isD2DPartner = parentSale.partner?.partner_type === 'D2D';
    const operatorUserIds = parentSale.operator?.notification_user_ids;
    let adminRecipients = [];
    let partnerRecipients = [];
    let notificationRecipients = [];

    // CALL 1 recipients: operator-specific users + always admins, or all admins/BO
    if (operatorUserIds && Array.isArray(operatorUserIds) && operatorUserIds.length > 0) {
      const { data: operatorUsers } = await supabase
        .from('users')
        .select('email, name, id')
        .in('id', operatorUserIds)
        .eq('email_alerts_enabled', true);
      adminRecipients = (operatorUsers || []).map(u => ({ email: u.email, name: u.name }));

      const { data: extraAdmins } = await supabase
        .from('users')
        .select('email, name, id')
        .eq('role', 'admin')
        .eq('email_alerts_enabled', true)
        .not('id', 'in', `(${operatorUserIds.join(',')})`);
      if (extraAdmins && extraAdmins.length > 0) {
        const existing = new Set(adminRecipients.map(r => r.email));
        extraAdmins.forEach(u => {
          if (!existing.has(u.email)) {
            adminRecipients.push({ email: u.email, name: u.name });
          }
        });
      }
    } else {
      const { data: adminBoUsers } = await supabase
        .from('users')
        .select('email, name')
        .in('role', ['admin', 'bo'])
        .eq('email_alerts_enabled', true);
      adminRecipients = adminBoUsers || [];
    }

    // CALL 2 recipients: partner/creator users (skip for D2D)
    if (!isD2DPartner) {
      const userIds = [parentSale.partner?.user_id, parentSale.created_by_user_id].filter(Boolean);
      if (userIds.length > 0) {
        const { data: partnerUsers } = await supabase
          .from('users')
          .select('email, name')
          .in('id', userIds)
          .eq('email_alerts_enabled', true);
        partnerRecipients = partnerUsers || [];
      }
    }

    // CALL 3 recipients: operator notification_emails (external addresses, no partner info)
    if (parentSale.operator?.notification_emails && Array.isArray(parentSale.operator.notification_emails)) {
      parentSale.operator.notification_emails.forEach(email => {
        if (email && email.trim()) {
          notificationRecipients.push({ email: email.trim(), name: parentSale.operator.name });
        }
      });
    }

    let sentCount = 0;
    const errors = [];

    if (adminRecipients.length > 0) {
      try {
        await sendEmail({ to_recipients: adminRecipients, show_partner: true, include_attachments: false, attachments: [] });
        sentCount++;
      } catch (e) { errors.push(e.message); }
    }

    if (partnerRecipients.length > 0) {
      try {
        await sendEmail({ to_recipients: partnerRecipients, show_partner: true, include_attachments: false, attachments: [] });
        sentCount++;
      } catch (e) { errors.push(e.message); }
    }

    if (notificationRecipients.length > 0) {
      try {
        await sendEmail({ to_recipients: notificationRecipients, show_partner: false, include_attachments: true });
        sentCount++;
      } catch (e) { errors.push(e.message); }
    }

    if (sentCount === 0 && errors.length > 0) {
      throw new Error(errors[0]);
    }

    const totalRecipients = adminRecipients.length + partnerRecipients.length + notificationRecipients.length;

    return {
      success: true,
      to_count: adminRecipients.length,
      bcc_count: partnerRecipients.length + notificationRecipients.length,
      sent_count: sentCount,
      total_recipients: totalRecipients,
    };
  },

  async sendInternalTreatmentEmail(saleId) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { data: sale, error: saleError } = await supabase
      .from('sales')
      .select(`
        *,
        partner:partners!sales_partner_id_fkey(id, name, user_id, partner_type),
        operator:operators!sales_operator_id_fkey(id, name, notification_emails, notification_user_ids, email_fields, email_envio, email_envio_password, requires_additional_services)
      `)
      .eq('id', saleId)
      .maybeSingle();

    if (saleError || !sale) throw new Error('Sale not found');

    const parentSaleIdForPoints = sale.parent_sale_id || saleId;
    let parentSale = sale;
    if ((sale.sale_type === 'multiponto' || sale.sale_type === 'multilocal') && sale.parent_sale_id) {
      const { data: pSale } = await supabase
        .from('sales')
        .select(`
          *,
          partner:partners!sales_partner_id_fkey(id, name, user_id, partner_type),
          operator:operators!sales_operator_id_fkey(id, name, notification_emails, notification_user_ids, email_fields, email_envio, email_envio_password, requires_additional_services)
        `)
        .eq('id', sale.parent_sale_id)
        .maybeSingle();
      if (pSale) parentSale = pSale;
    }

    const { data: attachmentsData } = await supabase
      .from('sales')
      .select('attachments')
      .eq('id', parentSaleIdForPoints)
      .maybeSingle();

    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

    const fromEmail = parentSale.operator?.email_envio ? `${parentSale.operator.email_envio}@mpgrupo.pt` : null;
    const fromSmtpPass = (parentSale.operator?.email_envio && parentSale.operator?.email_envio_password)
      ? parentSale.operator.email_envio_password
      : null;

    let energyPointsList = null;
    if (parentSale.sale_type === 'multiponto' || parentSale.sale_type === 'multilocal') {
      const { data: points } = await supabase
        .from('sales_energy_points')
        .select('point_type, point_code, power_kva, tier, inst_street, inst_postal_code, inst_locality, installation_address, billing_address, energy_type, entry_type, voltage_type, additional_services, tariff_schedule, campaign, has_direct_debit, has_electronic_invoice')
        .eq('sale_id', parentSaleIdForPoints)
        .order('created_at', { ascending: true });
      if (points && points.length > 0) {
        energyPointsList = points.map(pt => ({
          point_type: pt.point_type,
          point_code: pt.point_code || '',
          power_kva: pt.power_kva || null,
          tier: pt.tier || null,
          inst_street: pt.inst_street || null,
          inst_postal_code: pt.inst_postal_code || null,
          inst_locality: pt.inst_locality || null,
          installation_address: pt.installation_address || null,
          billing_address: pt.billing_address || null,
          energy_type: pt.energy_type || null,
          entry_type: pt.entry_type || null,
          voltage_type: pt.voltage_type || null,
          additional_services: pt.additional_services || null,
          tariff_schedule: pt.tariff_schedule || null,
          campaign: pt.campaign || null,
          has_direct_debit: pt.has_direct_debit || false,
          has_electronic_invoice: pt.has_electronic_invoice || false,
        }));
      }
    }

    const basePayload = {
      sale_code: parentSale.sale_code,
      customer_name: parentSale.client_name,
      customer_nif: parentSale.client_nif || '',
      operator_name: parentSale.operator?.name || 'N/A',
      partner_name: parentSale.partner?.name || parentSale.partner_name || 'N/A',
      message: `Venda para tratamento interno - ${parentSale.client_name}`,
      attachments: attachmentsData?.attachments || [],
      sale_id: parentSale.id,
      scope: parentSale.scope,
      client_contact: parentSale.client_contact,
      client_email: parentSale.client_email,
      client_iban: parentSale.client_iban,
      address: [parentSale.street, parentSale.postal_code, parentSale.locality].filter(Boolean).join(', '),
      installation_address: parentSale.installation_address,
      billing_address: parentSale.billing_address,
      entry_type: parentSale.entry_type,
      energy_sale_type: parentSale.energy_sale_type,
      cpe: parentSale.cpe,
      power: parentSale.power,
      cui: parentSale.cui,
      tier: parentSale.tier,
      autoriza_documentos: parentSale.autoriza_documentos,
      service_type: parentSale.service_type,
      activation_type: parentSale.activation_type,
      monthly_value: parentSale.monthly_value,
      has_tv: parentSale.has_tv,
      has_net: parentSale.has_net,
      has_lr: parentSale.has_lr,
      has_direct_debit: parentSale.has_direct_debit,
      has_electronic_invoice: parentSale.has_electronic_invoice,
      fix_ported: parentSale.fix_ported,
      fix_number: parentSale.fix_number,
      fix_operator: parentSale.fix_operator,
      fix_cvp: parentSale.fix_cvp,
      mobile_count: parentSale.mobile_count,
      mobile_numbers: parentSale.mobile_numbers,
      observations: parentSale.observations,
      email_fields: parentSale.operator?.email_fields || null,
      voltage_type: parentSale.voltage_type,
      additional_services: parentSale.additional_services,
      operator_requires_additional_services: parentSale.operator?.requires_additional_services || false,
      campaign: parentSale.campaign,
      tariff_schedule: parentSale.tariff_schedule,
      sale_type: parentSale.sale_type || 'normal',
      from_email: fromEmail,
      from_smtp_user: fromEmail,
      from_smtp_pass: fromSmtpPass,
      ...(energyPointsList ? { energy_points_list: energyPointsList } : {}),
    };

    const operatorUserIds = parentSale.operator?.notification_user_ids;
    let recipients = [];

    if (operatorUserIds && Array.isArray(operatorUserIds) && operatorUserIds.length > 0) {
      const { data: operatorUsers } = await supabase
        .from('users')
        .select('email, name')
        .in('id', operatorUserIds)
        .eq('email_alerts_enabled', true);
      recipients = (operatorUsers || []).map(u => ({ email: u.email, name: u.name }));
    } else {
      const { data: adminBoUsers } = await supabase
        .from('users')
        .select('email, name')
        .in('role', ['admin', 'bo'])
        .eq('email_alerts_enabled', true);
      recipients = adminBoUsers || [];
    }

    if (recipients.length === 0) {
      return { success: true, to_count: 0, sent_count: 0, total_recipients: 0 };
    }

    const finalPayload = {
      ...basePayload,
      to_recipients: recipients,
      show_partner: false,
      include_attachments: true,
      is_internal_treatment: true,
    };

    const response = await fetch(`${supabaseUrl}/functions/v1/send-new-sale-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${supabaseAnonKey}`,
      },
      body: JSON.stringify(finalPayload),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Failed to send internal treatment email');
    }

    return {
      success: true,
      to_count: recipients.length,
      sent_count: 1,
      total_recipients: recipients.length,
    };
  },

  async sendBlockedSaleEmail(saleId) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { data: sale, error: saleError } = await supabase
      .from('sales')
      .select(`
        *,
        partner:partners!sales_partner_id_fkey(id, name, user_id, partner_type),
        operator:operators!sales_operator_id_fkey(id, name, notification_emails, notification_user_ids, email_fields, email_envio, email_envio_password, requires_additional_services)
      `)
      .eq('id', saleId)
      .maybeSingle();

    if (saleError || !sale) throw new Error('Sale not found');

    const parentSaleIdForPoints = sale.parent_sale_id || saleId;
    let parentSale = sale;
    if ((sale.sale_type === 'multiponto' || sale.sale_type === 'multilocal') && sale.parent_sale_id) {
      const { data: pSale } = await supabase
        .from('sales')
        .select(`
          *,
          partner:partners!sales_partner_id_fkey(id, name, user_id, partner_type),
          operator:operators!sales_operator_id_fkey(id, name, notification_emails, notification_user_ids, email_fields, email_envio, email_envio_password, requires_additional_services)
        `)
        .eq('id', sale.parent_sale_id)
        .maybeSingle();
      if (pSale) parentSale = pSale;
    }

    const { data: attachmentsData } = await supabase
      .from('sales')
      .select('attachments')
      .eq('id', parentSaleIdForPoints)
      .maybeSingle();

    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

    const fromEmail = parentSale.operator?.email_envio ? `${parentSale.operator.email_envio}@mpgrupo.pt` : null;
    const fromSmtpPass = (parentSale.operator?.email_envio && parentSale.operator?.email_envio_password)
      ? parentSale.operator.email_envio_password
      : null;

    let energyPointsList = null;
    if (parentSale.sale_type === 'multiponto' || parentSale.sale_type === 'multilocal') {
      const { data: points } = await supabase
        .from('sales_energy_points')
        .select('point_type, point_code, power_kva, tier, inst_street, inst_postal_code, inst_locality, installation_address, billing_address, energy_type, entry_type, voltage_type, additional_services, tariff_schedule, campaign, has_direct_debit, has_electronic_invoice')
        .eq('sale_id', parentSaleIdForPoints)
        .order('created_at', { ascending: true });
      if (points && points.length > 0) {
        energyPointsList = points.map(pt => ({
          point_type: pt.point_type,
          point_code: pt.point_code || '',
          power_kva: pt.power_kva || null,
          tier: pt.tier || null,
          inst_street: pt.inst_street || null,
          inst_postal_code: pt.inst_postal_code || null,
          inst_locality: pt.inst_locality || null,
          installation_address: pt.installation_address || null,
          billing_address: pt.billing_address || null,
          energy_type: pt.energy_type || null,
          entry_type: pt.entry_type || null,
          voltage_type: pt.voltage_type || null,
          additional_services: pt.additional_services || null,
          tariff_schedule: pt.tariff_schedule || null,
          campaign: pt.campaign || null,
          has_direct_debit: pt.has_direct_debit || false,
          has_electronic_invoice: pt.has_electronic_invoice || false,
        }));
      }
    }

    const basePayload = {
      sale_code: parentSale.sale_code,
      customer_name: parentSale.client_name,
      customer_nif: parentSale.client_nif || '',
      operator_name: parentSale.operator?.name || 'N/A',
      partner_name: parentSale.partner?.name || parentSale.partner_name || 'N/A',
      message: `VENDA BLOQUEADA - Venda para validacao: ${parentSale.client_name}`,
      attachments: attachmentsData?.attachments || [],
      sale_id: parentSale.id,
      scope: parentSale.scope,
      client_contact: parentSale.client_contact,
      client_email: parentSale.client_email,
      client_iban: parentSale.client_iban,
      address: [parentSale.street, parentSale.postal_code, parentSale.locality].filter(Boolean).join(', '),
      installation_address: parentSale.installation_address,
      billing_address: parentSale.billing_address,
      entry_type: parentSale.entry_type,
      energy_sale_type: parentSale.energy_sale_type,
      cpe: parentSale.cpe,
      power: parentSale.power,
      cui: parentSale.cui,
      tier: parentSale.tier,
      autoriza_documentos: parentSale.autoriza_documentos,
      service_type: parentSale.service_type,
      activation_type: parentSale.activation_type,
      monthly_value: parentSale.monthly_value,
      has_tv: parentSale.has_tv,
      has_net: parentSale.has_net,
      has_lr: parentSale.has_lr,
      has_direct_debit: parentSale.has_direct_debit,
      has_electronic_invoice: parentSale.has_electronic_invoice,
      fix_ported: parentSale.fix_ported,
      fix_number: parentSale.fix_number,
      fix_operator: parentSale.fix_operator,
      fix_cvp: parentSale.fix_cvp,
      mobile_count: parentSale.mobile_count,
      mobile_numbers: parentSale.mobile_numbers,
      observations: parentSale.observations,
      email_fields: parentSale.operator?.email_fields || null,
      voltage_type: parentSale.voltage_type,
      additional_services: parentSale.additional_services,
      operator_requires_additional_services: parentSale.operator?.requires_additional_services || false,
      campaign: parentSale.campaign,
      tariff_schedule: parentSale.tariff_schedule,
      sale_type: parentSale.sale_type || 'normal',
      from_email: fromEmail,
      from_smtp_user: fromEmail,
      from_smtp_pass: fromSmtpPass,
      is_blocked_sale: true,
      ...(energyPointsList ? { energy_points_list: energyPointsList } : {}),
    };

    const operatorUserIds = parentSale.operator?.notification_user_ids;
    let recipients = [];

    if (operatorUserIds && Array.isArray(operatorUserIds) && operatorUserIds.length > 0) {
      const { data: operatorUsers } = await supabase
        .from('users')
        .select('email, name')
        .in('id', operatorUserIds)
        .eq('email_alerts_enabled', true);
      recipients = (operatorUsers || []).map(u => ({ email: u.email, name: u.name }));
    } else {
      const { data: adminBoUsers } = await supabase
        .from('users')
        .select('email, name')
        .in('role', ['admin', 'bo'])
        .eq('email_alerts_enabled', true);
      recipients = adminBoUsers || [];
    }

    if (recipients.length === 0) {
      return { success: true, to_count: 0, sent_count: 0, total_recipients: 0 };
    }

    const finalPayload = {
      ...basePayload,
      to_recipients: recipients,
      show_partner: false,
      include_attachments: true,
    };

    const response = await fetch(`${supabaseUrl}/functions/v1/send-new-sale-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${supabaseAnonKey}`,
      },
      body: JSON.stringify(finalPayload),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Failed to send blocked sale email');
    }

    return {
      success: true,
      to_count: recipients.length,
      sent_count: 1,
      total_recipients: recipients.length,
    };
  },

  async sendPendingValidationEmail(saleId, validationReasons = '') {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { data: sale, error: saleError } = await supabase
      .from('sales')
      .select(`
        *,
        partner:partners!sales_partner_id_fkey(id, name, user_id, partner_type),
        operator:operators!sales_operator_id_fkey(id, name, notification_emails, notification_user_ids, email_fields, email_envio, email_envio_password, requires_additional_services)
      `)
      .eq('id', saleId)
      .maybeSingle();

    if (saleError || !sale) throw new Error('Sale not found');

    const parentSaleIdForPoints = sale.parent_sale_id || saleId;
    let parentSale = sale;
    if ((sale.sale_type === 'multiponto' || sale.sale_type === 'multilocal') && sale.parent_sale_id) {
      const { data: pSale } = await supabase
        .from('sales')
        .select(`
          *,
          partner:partners!sales_partner_id_fkey(id, name, user_id, partner_type),
          operator:operators!sales_operator_id_fkey(id, name, notification_emails, notification_user_ids, email_fields, email_envio, email_envio_password, requires_additional_services)
        `)
        .eq('id', sale.parent_sale_id)
        .maybeSingle();
      if (pSale) parentSale = pSale;
    }

    const { data: attachmentsData } = await supabase
      .from('sales')
      .select('attachments')
      .eq('id', parentSaleIdForPoints)
      .maybeSingle();

    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

    const fromEmail = parentSale.operator?.email_envio ? `${parentSale.operator.email_envio}@mpgrupo.pt` : null;
    const fromSmtpPass = (parentSale.operator?.email_envio && parentSale.operator?.email_envio_password)
      ? parentSale.operator.email_envio_password
      : null;

    let energyPointsList = null;
    if (parentSale.sale_type === 'multiponto' || parentSale.sale_type === 'multilocal') {
      const { data: points } = await supabase
        .from('sales_energy_points')
        .select('point_type, point_code, power_kva, tier, inst_street, inst_postal_code, inst_locality, installation_address, billing_address, energy_type, entry_type, voltage_type, additional_services, tariff_schedule, campaign, has_direct_debit, has_electronic_invoice')
        .eq('sale_id', parentSaleIdForPoints)
        .order('created_at', { ascending: true });
      if (points && points.length > 0) {
        energyPointsList = points.map(pt => ({
          point_type: pt.point_type,
          point_code: pt.point_code || '',
          power_kva: pt.power_kva || null,
          tier: pt.tier || null,
          inst_street: pt.inst_street || null,
          inst_postal_code: pt.inst_postal_code || null,
          inst_locality: pt.inst_locality || null,
          installation_address: pt.installation_address || null,
          billing_address: pt.billing_address || null,
          energy_type: pt.energy_type || null,
          entry_type: pt.entry_type || null,
          voltage_type: pt.voltage_type || null,
          additional_services: pt.additional_services || null,
          tariff_schedule: pt.tariff_schedule || null,
          campaign: pt.campaign || null,
          has_direct_debit: pt.has_direct_debit || false,
          has_electronic_invoice: pt.has_electronic_invoice || false,
        }));
      }
    }

    const basePayload = {
      sale_code: parentSale.sale_code,
      customer_name: parentSale.client_name,
      customer_nif: parentSale.client_nif || '',
      operator_name: parentSale.operator?.name || 'N/A',
      partner_name: parentSale.partner?.name || parentSale.partner_name || 'N/A',
      message: `Venda para validacao${validationReasons ? ': ' + validationReasons : ''} - ${parentSale.client_name}`,
      attachments: attachmentsData?.attachments || [],
      sale_id: parentSale.id,
      scope: parentSale.scope,
      client_contact: parentSale.client_contact,
      client_email: parentSale.client_email,
      client_iban: parentSale.client_iban,
      address: [parentSale.street, parentSale.postal_code, parentSale.locality].filter(Boolean).join(', '),
      installation_address: parentSale.installation_address,
      billing_address: parentSale.billing_address,
      entry_type: parentSale.entry_type,
      energy_sale_type: parentSale.energy_sale_type,
      cpe: parentSale.cpe,
      power: parentSale.power,
      cui: parentSale.cui,
      tier: parentSale.tier,
      autoriza_documentos: parentSale.autoriza_documentos,
      service_type: parentSale.service_type,
      activation_type: parentSale.activation_type,
      monthly_value: parentSale.monthly_value,
      has_tv: parentSale.has_tv,
      has_net: parentSale.has_net,
      has_lr: parentSale.has_lr,
      has_direct_debit: parentSale.has_direct_debit,
      has_electronic_invoice: parentSale.has_electronic_invoice,
      fix_ported: parentSale.fix_ported,
      fix_number: parentSale.fix_number,
      fix_operator: parentSale.fix_operator,
      fix_cvp: parentSale.fix_cvp,
      mobile_count: parentSale.mobile_count,
      mobile_numbers: parentSale.mobile_numbers,
      observations: parentSale.observations,
      email_fields: parentSale.operator?.email_fields || null,
      voltage_type: parentSale.voltage_type,
      additional_services: parentSale.additional_services,
      operator_requires_additional_services: parentSale.operator?.requires_additional_services || false,
      campaign: parentSale.campaign,
      tariff_schedule: parentSale.tariff_schedule,
      sale_type: parentSale.sale_type || 'normal',
      from_email: fromEmail,
      from_smtp_user: fromEmail,
      from_smtp_pass: fromSmtpPass,
      is_pending_validation: true,
      ...(energyPointsList ? { energy_points_list: energyPointsList } : {}),
    };

    const operatorUserIds = parentSale.operator?.notification_user_ids;
    let recipients = [];

    if (operatorUserIds && Array.isArray(operatorUserIds) && operatorUserIds.length > 0) {
      const { data: operatorUsers } = await supabase
        .from('users')
        .select('email, name')
        .in('id', operatorUserIds)
        .eq('email_alerts_enabled', true);
      recipients = (operatorUsers || []).map(u => ({ email: u.email, name: u.name }));
    } else {
      const { data: adminBoUsers } = await supabase
        .from('users')
        .select('email, name')
        .in('role', ['admin', 'bo'])
        .eq('email_alerts_enabled', true);
      recipients = adminBoUsers || [];
    }

    if (recipients.length === 0) {
      return { success: true, to_count: 0, sent_count: 0, total_recipients: 0 };
    }

    const finalPayload = {
      ...basePayload,
      to_recipients: recipients,
      show_partner: false,
      include_attachments: true,
    };

    const response = await fetch(`${supabaseUrl}/functions/v1/send-new-sale-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${supabaseAnonKey}`,
      },
      body: JSON.stringify(finalPayload),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Failed to send pending validation email');
    }

    return {
      success: true,
      to_count: recipients.length,
      sent_count: 1,
      total_recipients: recipients.length,
    };
  },

  async startTreatment(saleId) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { data, error } = await supabase.rpc('start_treatment', { p_sale_id: saleId });
    if (error) throw new Error(error.message);
    if (!data?.success) throw new Error('Esta venda já está reservada para outro utilizador.');

    return data;
  },

  async markInternalTreatmentDone(saleId, oportunidadeNumber, options = {}) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { data: currentUser } = await supabase
      .from('users')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    if (!currentUser || !['admin', 'bo'].includes(currentUser.role)) {
      throw new Error('Only administrators and backoffice can mark treatment as done');
    }

    if (!oportunidadeNumber || !oportunidadeNumber.trim()) {
      throw new Error('O número de oportunidade/registo é obrigatório');
    }

    const { error: rpcError } = await supabase.rpc('complete_treatment', {
      p_sale_id: saleId,
      p_oportunidade_number: oportunidadeNumber.trim(),
    });
    if (rpcError) throw new Error(rpcError.message);

    await this.resendNewSaleEmail(saleId, {
      oportunidade_number: oportunidadeNumber.trim(),
    }, true);

    return { success: true };
  },

  async resendEditAlert(saleId) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated');

    const { data: currentUser } = await supabase
      .from('users')
      .select('role, name')
      .eq('id', user.id)
      .maybeSingle();

    if (!currentUser || !['admin', 'bo'].includes(currentUser.role)) {
      throw new Error('Only administrators and backoffice can resend alerts');
    }

    const { data: sale, error: saleError } = await supabase
      .from('sales')
      .select('sale_code, partner_id, created_by_user_id')
      .eq('id', saleId)
      .maybeSingle();

    if (saleError || !sale) throw new Error('Sale not found');

    const { data: recipients } = await supabase.rpc('get_alert_recipients', {
      p_sale_id: saleId,
      p_partner_id: sale.partner_id,
      p_created_by_user_id: sale.created_by_user_id,
    });

    const userIds = recipients ? recipients.map(r => r.user_id) : [];

    const { error: alertError } = await supabase
      .from('alerts')
      .insert({
        type: 'sale_edit',
        sale_id: saleId,
        sale_code: sale.sale_code,
        message: `Email de alerta reenviado manualmente por ${currentUser.name}`,
        user_ids: userIds,
        created_by: user.id,
        created_by_name: currentUser.name,
      });

    if (alertError) throw alertError;

    return { success: true, recipients_count: userIds.length };
  },

  async markPaidToPartner(saleIds, paid) {
    if (!saleIds || saleIds.length === 0) return;
    const { error } = await supabase
      .from('sales')
      .update({ paid_to_partner: paid, paid_to_partner_at: paid ? new Date().toISOString() : null })
      .in('id', saleIds);
    if (error) throw error;
  },

  async markPaidToOperator(saleIds, paid) {
    if (!saleIds || saleIds.length === 0) return;
    const { error } = await supabase
      .from('sales')
      .update({ paid_to_operator: paid, payment_date: paid ? new Date().toISOString().split('T')[0] : null })
      .in('id', saleIds);
    if (error) throw error;
  }
};
