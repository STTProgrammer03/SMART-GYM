import { sqlTypesFor } from './database.js';

export class MemberRepository {
  constructor(connection, workspace, inTransaction = false, types = sqlTypesFor(connection)) {
    this.connection = connection;
    this.workspace = workspace;
    this.inTransaction = inTransaction;
    this.types = types;
  }

  async query(text, parameters = {}) {
    const sql = this.types;
    const request = this.connection.request();
    request.input('workspace', sql.NVarChar(128), this.workspace);
    for (const [name, value] of Object.entries(parameters)) {
      request.input(name, Buffer.isBuffer(value) ? sql.VarBinary(sql.MAX) : value instanceof Date ? sql.DateTime2 :
        typeof value === 'boolean' ? sql.Bit : Number.isInteger(value) ? sql.Int : sql.NVarChar(sql.MAX), value);
    }
    return (await request.query(text)).recordset ?? [];
  }

  async transaction(action) {
    if (this.inTransaction) return action(this);
    const transaction = this.connection.transaction();
    await transaction.begin();
    try {
      const result = await action(new MemberRepository(transaction, this.workspace, true, this.types));
      await transaction.commit();
      return result;
    } catch (error) {
      await transaction.rollback().catch(() => {});
      throw error;
    }
  }

  plans() {
    return this.query(`SELECT id, name, price_cents AS priceCents,
      COALESCE(duration_value, duration_days) AS durationValue, duration_unit AS durationUnit
      FROM dbo.membership_plans WHERE workspace_id=@workspace
      AND is_active=1 AND deleted_at IS NULL AND is_registration_fee=0 ORDER BY price_cents, name`);
  }

  async staff(id, login = false) {
    const rows = await this.query(`SELECT TOP (2) s.id, s.employee_no AS memberId,
      s.full_name AS name, s.whatsapp_number AS phone, s.email,
      CONVERT(varchar(10), p.birth_date, 23) AS birthDate,
      COALESCE(p.photo_key,s.photo_key) AS photoKey,
p.photo_key AS memberPhotoKey,
 COALESCE(p.push_enabled,1) AS pushEnabled
      FROM dbo.isapi_staff s LEFT JOIN dbo.member_app_profiles p ON p.staff_id=s.id
      WHERE s.workspace_id=@workspace AND s.is_active=1 AND s.person_type='MEMBER'
      AND (s.id=@id ${login ? 'OR s.employee_no=@id' : ''})`, { id });
    return rows.length === 1 ? rows[0] : null;
  }

async staffByPhone(phone) {
  const rows = await this.query(`SELECT TOP (2)
      s.id,
      s.employee_no AS memberId,
      s.full_name AS name,
      s.whatsapp_number AS phone,
      s.email,
      CONVERT(varchar(10), p.birth_date, 23) AS birthDate,
      COALESCE(p.photo_key,s.photo_key) AS photoKey,
      COALESCE(p.push_enabled,1) AS pushEnabled
    FROM dbo.isapi_staff s
    LEFT JOIN dbo.member_app_profiles p ON p.staff_id=s.id
    WHERE s.workspace_id=@workspace
      AND s.is_active=1
      AND s.person_type='MEMBER'
      AND (
        s.whatsapp_number=@phone
        OR s.whatsapp_number='0' + SUBSTRING(@phone,3,50)
      )`, { phone });

  return rows.length === 1 ? rows[0] : null;
}

  async staffByEmail(email) {
    const rows = await this.query(`SELECT TOP (2) s.id, s.employee_no AS memberId,
      s.full_name AS name, s.whatsapp_number AS phone, s.email,
      CONVERT(varchar(10), p.birth_date, 23) AS birthDate,
      COALESCE(p.photo_key,s.photo_key) AS photoKey, COALESCE(p.push_enabled,1) AS pushEnabled
      FROM dbo.isapi_staff s LEFT JOIN dbo.member_app_profiles p ON p.staff_id=s.id
      WHERE s.workspace_id=@workspace AND s.is_active=1 AND s.person_type='MEMBER' AND LOWER(s.email)=LOWER(@email)`, { email });
    return rows.length === 1 ? rows[0] : null;
  }

  async pinMemberByPhone(identifier) {
    const rows = await this.query(`
      SELECT TOP (2) s.id, p.pin_hash AS pinHash
      FROM dbo.isapi_staff s
      LEFT JOIN dbo.member_app_pins p ON p.staff_id=s.id
      CROSS APPLY (SELECT REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
        s.whatsapp_number,' ',''),'+',''),'-',''),'(',''),')',''),'.','') AS digits) phone
      WHERE s.workspace_id=@workspace AND s.is_active=1 AND s.person_type='MEMBER'
        AND (CASE WHEN phone.digits LIKE '01%' THEN '6'+phone.digits ELSE phone.digits END)=@identifier
    `, { identifier });
    return rows.length === 1 ? rows[0] : null;
  }

  async renewalMember(memberId, phoneNumber) {
    const rows = await this.query(`
      SELECT TOP (2) s.id
      FROM dbo.isapi_staff s
      CROSS APPLY (SELECT REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
        s.whatsapp_number,' ',''),'+',''),'-',''),'(',''),')',''),'.','') AS digits) phone
      WHERE s.workspace_id=@workspace AND s.is_active=1 AND s.person_type='MEMBER'
        AND (@memberId IS NULL OR s.employee_no=@memberId)
        AND (CASE WHEN phone.digits LIKE '01%' THEN '6'+phone.digits ELSE phone.digits END)=@phoneNumber
    `, { memberId, phoneNumber });
    return rows.length === 1 ? rows[0] : null;
  }

  async recordPinAttempt(key) {
    const [row] = await this.query(`
      MERGE dbo.member_app_login_attempts WITH (HOLDLOCK) AS a
      USING (SELECT @key AS lookup_hash) AS s ON s.lookup_hash=a.lookup_hash
      WHEN MATCHED THEN UPDATE SET
        attempts=CASE
          WHEN a.window_started_at <= DATEADD(minute,-15,SYSUTCDATETIME()) THEN 1
          WHEN a.attempts < 1000 THEN a.attempts+1 ELSE a.attempts END,
        window_started_at=CASE WHEN a.window_started_at <= DATEADD(minute,-15,SYSUTCDATETIME())
          THEN SYSUTCDATETIME() ELSE a.window_started_at END
      WHEN NOT MATCHED THEN INSERT(lookup_hash,attempts,window_started_at) VALUES(s.lookup_hash,1,SYSUTCDATETIME())
      OUTPUT inserted.attempts;
    `, { key });
    return row.attempts;
  }

  async resetMemberPin(staffId, pinHash) {
    await this.query(`
      MERGE dbo.member_app_pins WITH (HOLDLOCK) AS p
      USING (SELECT s.id FROM dbo.isapi_staff s WHERE s.id=@staffId AND s.workspace_id=@workspace
        AND s.is_active=1 AND s.person_type='MEMBER') AS s ON s.id=p.staff_id
      WHEN MATCHED THEN UPDATE SET pin_hash=@pinHash,updated_at=SYSUTCDATETIME()
      WHEN NOT MATCHED THEN INSERT(staff_id,pin_hash,updated_at) VALUES(s.id,@pinHash,SYSUTCDATETIME());
      IF @@ROWCOUNT<>1 THROW 50000,'Member PIN unavailable',1;
      DELETE FROM dbo.member_app_sessions WHERE staff_id=@staffId AND workspace_id=@workspace;
    `, { staffId, pinHash });
  }

  async pinIsCurrent(staffId, pinHash) {
    const [row] = await this.query(`
      SELECT p.staff_id FROM dbo.member_app_pins p WITH (UPDLOCK,HOLDLOCK)
      JOIN dbo.isapi_staff s ON s.id=p.staff_id
      WHERE p.staff_id=@staffId AND p.pin_hash=@pinHash AND s.workspace_id=@workspace
        AND s.is_active=1 AND s.person_type='MEMBER'
    `, { staffId, pinHash });
    return Boolean(row);
  }

  async staffByEmailGlobal(email) {
    return this.queryGlobal(`SELECT TOP (2) s.id, s.employee_no AS memberId,
      s.full_name AS name, s.whatsapp_number AS phone, s.email,
      s.workspace_id AS workspaceId,
      CONVERT(varchar(10), p.birth_date, 23) AS birthDate,
      COALESCE(p.photo_key,s.photo_key) AS photoKey, COALESCE(p.push_enabled,1) AS pushEnabled
      FROM dbo.isapi_staff s LEFT JOIN dbo.member_app_profiles p ON p.staff_id=s.id
      WHERE s.is_active=1 AND s.person_type='MEMBER'
        AND LOWER(LTRIM(RTRIM(s.email)))=LOWER(LTRIM(RTRIM(@email)))`, { email });
  }

  async queryGlobal(text, parameters = {}) {
    const sql = this.types;
    const request = this.connection.request();
    for (const [name, value] of Object.entries(parameters)) {
      request.input(name, Buffer.isBuffer(value) ? sql.VarBinary(sql.MAX) : value instanceof Date ? sql.DateTime2 :
        typeof value === 'boolean' ? sql.Bit : Number.isInteger(value) ? sql.Int : sql.NVarChar(sql.MAX), value);
    }
    return (await request.query(text)).recordset ?? [];
  }

  async registrationEmailExistsGlobal(email) {
    const rows = await this.queryGlobal(`SELECT TOP (1) id FROM dbo.isapi_staff
      WHERE person_type='MEMBER' AND is_active=1
        AND LOWER(LTRIM(RTRIM(email)))=LOWER(LTRIM(RTRIM(@email)))
      UNION ALL SELECT TOP (1) id FROM dbo.member_app_requests
      WHERE kind='REGISTER' AND status IN ('PENDING','PROCESSING','APPROVED')
        AND LOWER(LTRIM(RTRIM(email)))=LOWER(LTRIM(RTRIM(@email)))`, { email });
    return rows.length > 0;
  }

  async application(id) {
    return (await this.query(`SELECT id, staff_id AS staffId, full_name AS name,
      phone, email, photo_key AS photoKey, status FROM dbo.member_app_requests
      WHERE workspace_id=@workspace AND id=@id AND kind='REGISTER'`, { id }))[0];
  }

  async registrationExists(phone) {
    return (await this.query(`SELECT TOP (1) id FROM dbo.isapi_staff
      WHERE workspace_id=@workspace AND person_type='MEMBER'
      AND (whatsapp_number=@phone OR whatsapp_number='0'+SUBSTRING(@phone,3,50))
      UNION ALL SELECT TOP (1) id FROM dbo.member_app_requests
      WHERE workspace_id=@workspace AND kind='REGISTER'
      AND status IN ('PENDING','PROCESSING','APPROVED')
      AND (phone=@phone OR phone='0'+SUBSTRING(@phone,3,50))`, { phone })).length > 0;
  }

  async registrationExistsByEmail(email) {
    return (await this.query(`SELECT TOP (1) id FROM dbo.isapi_staff
      WHERE workspace_id=@workspace AND person_type='MEMBER' AND LOWER(email)=LOWER(@email)
      UNION ALL SELECT TOP (1) id FROM dbo.member_app_requests
      WHERE workspace_id=@workspace AND kind='REGISTER' AND status IN ('PENDING','PROCESSING','APPROVED')
      AND LOWER(email)=LOWER(@email)`, { email })).length > 0;
  }

  async registrationMatchesMemberName(name) {
    const canonicalName = name.trim().replace(/\s+/gu, ' ');
    const rows = await this.query(`SELECT TOP (1) id FROM dbo.isapi_staff
      WHERE workspace_id=@workspace AND person_type='MEMBER'
        AND LOWER(TRIM(REPLACE(REPLACE(REPLACE(full_name, '  ', ' '), '  ', ' '), '  ', ' ')))=LOWER(@canonicalName)`,
    { canonicalName });
    return rows.length > 0;
  }

  async applicationByPhone(phone) {
    const rows = await this.query(`SELECT TOP (2) id, staff_id AS staffId,
      full_name AS name, phone, photo_key AS photoKey, status
      FROM dbo.member_app_requests WHERE workspace_id=@workspace AND kind='REGISTER'
      AND status IN ('PENDING','PROCESSING') AND (phone=@phone OR phone='0'+SUBSTRING(@phone,3,50))`, { phone });
    return rows.length === 1 ? rows[0] : null;
  }

  async applicationByEmail(email) {
    const rows = await this.query(`SELECT TOP (2) id, staff_id AS staffId, full_name AS name, phone, email, photo_key AS photoKey, status
      FROM dbo.member_app_requests WHERE workspace_id=@workspace AND kind='REGISTER'
      AND status IN ('PENDING','PROCESSING') AND LOWER(email)=LOWER(@email)`, { email });
    return rows.length === 1 ? rows[0] : null;
  }

  async session(hash) {
    return (await this.query(`SELECT s.staff_id AS staffId, s.request_id AS requestId, r.staff_id AS renewalStaffId
      FROM dbo.member_app_sessions s
      LEFT JOIN dbo.member_app_requests r
        ON r.id=s.request_id AND r.workspace_id=s.workspace_id AND r.kind='RENEW'
      WHERE s.workspace_id=@workspace AND s.token_hash=@hash AND s.expires_at>SYSUTCDATETIME()`, { hash }))[0];
  }

  // lifetimeHours defaults to the standard 7-day member session.
  createSession(hash, staffId, requestId, lifetimeHours = 24 * 7) {
    return this.query(`INSERT INTO dbo.member_app_sessions
      (token_hash,staff_id,request_id,expires_at,created_at,workspace_id)
      VALUES(@hash,@staffId,@requestId,DATEADD(hour,@hours,SYSUTCDATETIME()),SYSUTCDATETIME(),@workspace)`,
    { hash, staffId, requestId, hours: lifetimeHours });
  }

  bindRenewalCheckout(hash, staffId, requestId) {
    return this.query(`UPDATE s SET staff_id=NULL, request_id=@requestId
      OUTPUT inserted.request_id AS requestId
      FROM dbo.member_app_sessions s
      LEFT JOIN dbo.member_app_requests r
        ON r.id=s.request_id AND r.workspace_id=s.workspace_id AND r.kind='RENEW'
      WHERE s.workspace_id=@workspace AND s.token_hash=@hash AND s.expires_at>SYSUTCDATETIME()
        AND COALESCE(s.staff_id,r.staff_id)=@staffId`, { hash, staffId, requestId });
  }

  logout(hash) {
    return this.query('DELETE FROM dbo.member_app_sessions WHERE workspace_id=@workspace AND token_hash=@hash', { hash });
  }

  async membership(staffId) {
    return (await this.query(`SELECT TOP (1) p.name AS [plan], m.status,
      m.valid_start AS validStart, m.valid_end AS validEnd
      FROM dbo.memberships m JOIN dbo.isapi_staff s ON s.id=m.staff_id
      JOIN dbo.membership_plans p ON p.id=m.plan_id AND p.workspace_id=@workspace
      WHERE s.workspace_id=@workspace AND s.id=@staffId ORDER BY m.valid_end DESC`, { staffId }))[0] ?? null;
  }

  async membershipPeriods(staffId, membershipEnd) {
    return this.query(`SELECT p.name AS [plan],t.valid_start AS validStart,t.valid_end AS validEnd
      FROM dbo.membership_transactions t
      JOIN dbo.isapi_staff s ON s.id=t.staff_id AND s.workspace_id=@workspace
      JOIN dbo.membership_plans p ON p.id=t.plan_id AND p.workspace_id=@workspace
      WHERE t.staff_id=@staffId AND t.transaction_type IN ('NEW_MEMBERSHIP','RENEWAL')
        AND t.valid_start IS NOT NULL AND t.valid_end >= SYSUTCDATETIME()
        AND t.valid_end <= @membershipEnd
      ORDER BY t.valid_start,t.created_at,t.id`, { staffId, membershipEnd: new Date(membershipEnd) });
  }

  async membershipPlans() {
    return await this.query(`
      SELECT
        id,
        code,
        name,
        duration_days AS durationDays,
        duration_value AS durationValue,
        duration_unit AS durationUnit,
        price_cents AS priceCents,
        is_registration_fee AS isRegistrationFee
      FROM dbo.membership_plans
      WHERE workspace_id=@workspace
        AND is_active=1
        AND deleted_at IS NULL
      ORDER BY duration_days ASC
    `);
  }

  requests(staffId, requestId) {
    return this.query(`SELECT r.id,r.kind,r.status,r.rejection_reason AS reason,
      r.created_at AS createdAt,p.name AS [plan]
      FROM dbo.member_app_requests r LEFT JOIN dbo.membership_plans p
      ON p.id=r.plan_id AND p.workspace_id=@workspace
      WHERE r.workspace_id=@workspace AND (r.staff_id=@staffId OR r.id=@requestId)
      ORDER BY r.created_at DESC`, { staffId, requestId });
  }

  async lockRenewalMember(staffId) {
    await this.query(`SELECT id FROM dbo.isapi_staff WITH (UPDLOCK,HOLDLOCK)
      WHERE id=@staffId AND workspace_id=@workspace`, { staffId });
  }

  async pendingRenewal(staffId) {
    const rows = await this.query(`
      SELECT TOP (1)
        r.id,
        r.plan_id AS planId,
        r.workspace_id AS workspaceId,
        r.status,
        p.name AS planName,
        p.price_cents AS priceCents
      FROM dbo.member_app_requests r
      INNER JOIN dbo.membership_plans p
        ON p.id = r.plan_id
       AND p.workspace_id = r.workspace_id
      WHERE r.staff_id = @staffId
        AND r.workspace_id = @workspace
        AND r.kind = 'RENEW'
        AND r.status IN ('PENDING', 'PROCESSING')
      ORDER BY r.created_at DESC;
    `, { staffId });

    return rows[0] ?? null;
  }

  async settings() {
    return (await this.query(`SELECT TOP (1) payment_instructions AS paymentInstructions,
      contact_phone AS contactPhone,contact_email AS contactEmail,contact_hours AS contactHours
      FROM dbo.member_app_settings WHERE workspace_id=@workspace ORDER BY id`))[0] ?? {};
  }

  events(staffId) {
    return this.query(`SELECT e.direction,e.occurred_at AS occurredAt
      FROM dbo.access_events e JOIN dbo.isapi_staff s
      ON s.employee_no=e.employee_no AND s.workspace_id=e.workspace_id
      WHERE s.workspace_id=@workspace AND s.id=@staffId
      AND e.occurred_at>=DATEADD(hour,-8,CONVERT(datetime2,
        DATEADD(day,-6,CONVERT(date,DATEADD(hour,8,SYSUTCDATETIME())))))
      AND e.occurred_at<=SYSUTCDATETIME() ORDER BY e.occurred_at`, { staffId });
  }

  createRequest(data) {
    if (data.kind === 'REGISTER') {
      return this.query(`IF EXISTS (SELECT 1 FROM dbo.isapi_staff WITH (UPDLOCK,HOLDLOCK)
        WHERE workspace_id=@workspace AND person_type='MEMBER'
        AND (whatsapp_number=@phone OR whatsapp_number='0'+SUBSTRING(@phone,3,50)))
        OR EXISTS (SELECT 1 FROM dbo.member_app_requests WITH (UPDLOCK,HOLDLOCK)
        WHERE workspace_id=@workspace AND kind='REGISTER' AND status IN ('PENDING','PROCESSING','APPROVED')
         AND (phone=@phone OR phone='0'+SUBSTRING(@phone,3,50)))
        OR EXISTS (SELECT 1 FROM dbo.isapi_staff WITH (UPDLOCK,HOLDLOCK)
         WHERE person_type='MEMBER' AND is_active=1
         AND LOWER(LTRIM(RTRIM(email)))=LOWER(LTRIM(RTRIM(@email))))
        OR EXISTS (SELECT 1 FROM dbo.member_app_requests WITH (UPDLOCK,HOLDLOCK)
         WHERE kind='REGISTER' AND status IN ('PENDING','PROCESSING','APPROVED')
         AND LOWER(LTRIM(RTRIM(email)))=LOWER(LTRIM(RTRIM(@email))))
        THROW 50003, 'Registration already exists', 1;
        INSERT INTO dbo.member_app_requests
        (id,kind,staff_id,full_name,phone,email,plan_id,photo_key,receipt_key,status,created_at,updated_at,workspace_id)
        SELECT @id,'REGISTER',NULL,@name,@phone,@email,p.id,@photoKey,@receiptKey,'PENDING',
        SYSUTCDATETIME(),SYSUTCDATETIME(),@workspace
        FROM dbo.membership_plans p WHERE p.id=@planId AND p.workspace_id=@workspace
        AND p.is_active=1 AND p.deleted_at IS NULL AND p.is_registration_fee=0;
        IF @@ROWCOUNT=0 THROW 50001, 'Plan unavailable', 1;`, data);
    }
    return this.query(`INSERT INTO dbo.member_app_requests
      (id,kind,staff_id,full_name,phone,email,plan_id,photo_key,receipt_key,status,created_at,updated_at,workspace_id)
      SELECT @id,@kind,@staffId,@name,@phone,@email,p.id,@photoKey,@receiptKey,'PENDING',
        SYSUTCDATETIME(),SYSUTCDATETIME(),@workspace
      FROM dbo.membership_plans p WHERE p.id=@planId AND p.workspace_id=@workspace
      AND p.is_active=1 AND p.deleted_at IS NULL AND p.is_registration_fee=0;
      IF @@ROWCOUNT=0 THROW 50001, 'Plan unavailable', 1;`, data);
  }

  completeRegistration(id, photoKey, receiptKey) {
    return this.query(`UPDATE dbo.member_app_requests
      SET photo_key=COALESCE(@photoKey, photo_key), receipt_key=@receiptKey, updated_at=SYSUTCDATETIME()
      WHERE workspace_id=@workspace AND id=@id AND kind='REGISTER' AND status IN ('PENDING','PROCESSING');
      IF @@ROWCOUNT=0 THROW 50004, 'Registration request unavailable', 1;`,
      { id, photoKey, receiptKey });
  }

  updateProfile(staffId, data) {
    return this.query(`UPDATE dbo.isapi_staff SET full_name=@name,whatsapp_number=@phone,
      email=@email,photo_key=COALESCE(@photoKey,photo_key),updated_at=SYSUTCDATETIME() WHERE workspace_id=@workspace AND id=@staffId;
      IF @@ROWCOUNT=0 THROW 50002, 'Member unavailable', 1;
      UPDATE dbo.member_app_profiles WITH (UPDLOCK,SERIALIZABLE)
      SET birth_date=CONVERT(date,@birthDate),photo_key=COALESCE(@photoKey,photo_key)
      WHERE staff_id=@staffId;
      IF @@ROWCOUNT=0 INSERT INTO dbo.member_app_profiles(staff_id,birth_date,photo_key,push_enabled)
      VALUES(@staffId,CONVERT(date,@birthDate),@photoKey,1);`, { staffId, ...data });
  }

  updatePhoto(staffId, photoKey) {
    return this.query(`IF NOT EXISTS (SELECT 1 FROM dbo.isapi_staff
      WHERE id=@staffId AND workspace_id=@workspace AND is_active=1 AND person_type='MEMBER')
      THROW 50002, 'Member unavailable', 1;
      UPDATE dbo.isapi_staff SET photo_key=@photoKey,updated_at=SYSUTCDATETIME()
      WHERE id=@staffId AND workspace_id=@workspace;
      UPDATE dbo.member_app_profiles WITH (UPDLOCK,SERIALIZABLE)
      SET photo_key=@photoKey WHERE staff_id=@staffId;
      IF @@ROWCOUNT=0 INSERT INTO dbo.member_app_profiles(staff_id,photo_key,push_enabled)
      VALUES(@staffId,@photoKey,1);`, { staffId, photoKey });
  }

  savePhoto({ storageKey, bytes, contentType }) {
    return this.query(`INSERT INTO dbo.media_files
      (storage_key,media_kind,content_type,byte_size,content,created_at)
      VALUES(@storageKey,'PHOTO',@contentType,DATALENGTH(@bytes),@bytes,SYSUTCDATETIME())`,
      { storageKey, bytes, contentType });
  }

  // Called only with the photo key resolved from the authenticated identity.
  async mediaPhoto(storageKey) {
    const rows = await this.query(`SELECT TOP (2) content AS bytes, content_type AS contentType
      FROM dbo.media_files WHERE storage_key=@storageKey`, { storageKey });
    return rows.length === 1 ? rows[0] : null;
  }

  async workspaces(fixedWorkspace = null) {
  return this.query(`
    -- The API value is used as X-Workspace and must match
    -- isapi_staff.workspace_id.  The display code is not always the
    -- database workspace identifier.
    SELECT id AS code, name
    FROM dbo.workspaces
    WHERE @fixedWorkspace IS NULL OR id = @fixedWorkspace
    ORDER BY name
  `, { fixedWorkspace });
}

  async workspacesByPhone(phone, fixedWorkspace = null) {
    return this.query(`
      SELECT DISTINCT s.workspace_id AS workspaceId,
        COALESCE(w.name, s.workspace_id) AS name
      FROM dbo.isapi_staff s
      LEFT JOIN dbo.workspaces w ON w.id = s.workspace_id OR w.code = s.workspace_id
      WHERE s.is_active=1 AND s.person_type='MEMBER'
        AND (@fixedWorkspace IS NULL OR s.workspace_id = @fixedWorkspace)
        AND (s.whatsapp_number=@phone
          OR s.whatsapp_number='0' + SUBSTRING(@phone,3,50))
      ORDER BY name
    `, { phone, fixedWorkspace });
  }

  
  
async createPaymentTransaction({
  invoiceNo,
  terminalInvoiceNo = null,
  requestId,
  workspaceId,
  paymentMethod = 'NEXGO_N86'
}) {
  if (!['NEXGO_N86', 'HITPAY'].includes(paymentMethod)) {
    throw new Error('Unsupported payment method.');
  }

  if (paymentMethod === 'NEXGO_N86' && !terminalInvoiceNo) {
    throw new Error('Terminal invoice number is required for NEXGO.');
  }

  if (paymentMethod === 'HITPAY' && terminalInvoiceNo) {
    throw new Error('HitPay must not use a terminal invoice number.');
  }

  const rows = await this.query(`
    INSERT INTO dbo.member_payment_transactions
      (
        invoice_no,
        terminal_invoice_no,
        request_id,
        workspace_id,
        amount_cents,
        payment_method,
        payment_status,
        created_at,
        updated_at
      )
    OUTPUT
      inserted.invoice_no AS invoiceNo,
      inserted.terminal_invoice_no AS terminalInvoiceNo,
      inserted.request_id AS requestId,
      inserted.workspace_id AS workspaceId,
      inserted.amount_cents AS amountCents,
      inserted.payment_method AS paymentMethod,
      inserted.payment_status AS paymentStatus
    SELECT
      @invoiceNo,
      @terminalInvoiceNo,
      r.id,
      r.workspace_id,
      p.price_cents +
        CASE WHEN r.kind = 'REGISTER' THEN COALESCE((
          SELECT TOP (1) fee.price_cents FROM dbo.membership_plans fee
          WHERE fee.workspace_id = r.workspace_id AND fee.is_registration_fee = 1 AND fee.is_active = 1 AND fee.deleted_at IS NULL
          ORDER BY fee.price_cents, fee.name, fee.id
        ), 0) ELSE 0 END,
      @paymentMethod,
      'PENDING',
      SYSUTCDATETIME(),
      SYSUTCDATETIME()
    FROM dbo.member_app_requests r
    INNER JOIN dbo.membership_plans p
      ON p.id = r.plan_id
      AND p.workspace_id = r.workspace_id
    WHERE r.id = @requestId
      AND r.workspace_id = @paymentWorkspace
      AND r.status = 'PENDING'
      AND r.kind IN ('REGISTER', 'RENEW')
      AND p.is_active = 1
      AND p.deleted_at IS NULL
      AND p.is_registration_fee = 0;

    IF @@ROWCOUNT = 0
      THROW 50002, 'Membership request or plan unavailable.', 1;
  `, {
    invoiceNo,
    terminalInvoiceNo,
    requestId,
    paymentWorkspace: workspaceId,
    paymentMethod
  });

  return rows[0] ?? null;
}

  async paymentRequest(requestId) {
    const rows = await this.query(`
      SELECT
        r.id,
        r.kind,
        r.staff_id AS staffId,
        COALESCE(s.employee_no, r.id) AS memberId,
        COALESCE(s.full_name, r.full_name) AS customerName,
        CASE WHEN r.kind = 'RENEW' THEN s.email ELSE r.email END AS email,
        r.workspace_id AS workspaceId,
        r.plan_id AS planId,
        r.status,
        p.name AS planName,
        p.price_cents AS priceCents,
        p.price_cents +
          CASE WHEN r.kind = 'REGISTER' THEN COALESCE((
          SELECT TOP (1) fee.price_cents FROM dbo.membership_plans fee
          WHERE fee.workspace_id = r.workspace_id AND fee.is_registration_fee = 1 AND fee.is_active = 1 AND fee.deleted_at IS NULL
          ORDER BY fee.price_cents, fee.name, fee.id
        ), 0) ELSE 0 END
          AS amountCents
      FROM dbo.member_app_requests r
      LEFT JOIN dbo.isapi_staff s ON s.id = r.staff_id AND s.workspace_id = r.workspace_id
      INNER JOIN dbo.membership_plans p
        ON p.id = r.plan_id
       AND p.workspace_id = r.workspace_id
      WHERE r.id = @requestId
        AND r.workspace_id = @workspace
        AND r.status = 'PENDING'
        AND r.kind IN ('REGISTER', 'RENEW')
        AND p.is_active = 1
        AND p.deleted_at IS NULL
        AND p.is_registration_fee = 0;
    `, { requestId });

    return rows[0] ?? null;
  }

  async paymentRequestForHitPay(requestId) {
    const rows = await this.query(`
      SELECT
        r.id,
        r.kind,
        r.staff_id AS staffId,
        COALESCE(s.employee_no, r.id) AS memberId,
        COALESCE(s.full_name, r.full_name) AS customerName,
        CASE WHEN r.kind = 'RENEW' THEN s.email ELSE r.email END AS email,
        r.workspace_id AS workspaceId,
        r.plan_id AS planId,
        r.status,
        p.name AS planName,
        p.price_cents AS priceCents,
        p.price_cents +
          CASE WHEN r.kind = 'REGISTER' THEN COALESCE((
          SELECT TOP (1) fee.price_cents FROM dbo.membership_plans fee
          WHERE fee.workspace_id = r.workspace_id AND fee.is_registration_fee = 1 AND fee.is_active = 1 AND fee.deleted_at IS NULL
          ORDER BY fee.price_cents, fee.name, fee.id
        ), 0) ELSE 0 END
          AS amountCents
      FROM dbo.member_app_requests r
      LEFT JOIN dbo.isapi_staff s ON s.id = r.staff_id AND s.workspace_id = r.workspace_id
      INNER JOIN dbo.membership_plans p
        ON p.id = r.plan_id
       AND p.workspace_id = r.workspace_id
      WHERE r.id = @requestId
        AND r.workspace_id = @workspace
        AND r.status IN ('PENDING', 'APPROVED')
        AND r.kind IN ('REGISTER', 'RENEW')
        AND p.is_active = 1
        AND p.deleted_at IS NULL
        AND p.is_registration_fee = 0;
    `, { requestId });

    return rows[0] ?? null;
  }

  async claimCounterPayment(invoiceNo) {
    const rows = await this.query(`
      UPDATE t SET terminal_response=N'{"counterDispatch":"STARTED"}',updated_at=SYSUTCDATETIME()
      OUTPUT inserted.amount_cents AS amountCents, inserted.terminal_invoice_no AS terminalInvoiceNo
      FROM dbo.member_payment_transactions t
      JOIN dbo.member_app_requests r ON r.id=t.request_id COLLATE DATABASE_DEFAULT
        AND r.workspace_id=t.workspace_id COLLATE DATABASE_DEFAULT
      WHERE t.workspace_id=@workspace AND t.invoice_no=@invoiceNo AND t.payment_method='NEXGO_N86'
        AND t.payment_status='PENDING' AND t.terminal_response IS NULL AND r.status='PENDING';
    `, { invoiceNo });
    return rows[0];
  }

  async paymentTransactionByRequest(requestId) {
    const rows = await this.query(`
      SELECT TOP (1)
        id,
        invoice_no AS invoiceNo,
        request_id AS requestId,
        workspace_id AS workspaceId,
        amount_cents AS amountCents,
        payment_method AS paymentMethod,
        payment_status AS paymentStatus,
        terminal_response AS terminalResponse
      FROM dbo.member_payment_transactions
      WHERE request_id = @requestId
        AND workspace_id = @workspace
      ORDER BY created_at DESC, id DESC;
    `, { requestId });

    return rows[0] ?? null;
  }

  async paymentTransactionByHitPayRequestId(paymentRequestId) {
    const rows = await this.query(`
      SELECT TOP (1)
        id,
        invoice_no AS invoiceNo,
        request_id AS requestId,
        workspace_id AS workspaceId,
        amount_cents AS amountCents,
        payment_method AS paymentMethod,
        payment_status AS paymentStatus,
        terminal_response AS terminalResponse
      FROM dbo.member_payment_transactions
      WHERE payment_method = 'HITPAY'
        AND JSON_VALUE(
          terminal_response,
          '$.paymentRequestId'
        ) = @paymentRequestId
        AND workspace_id = @workspace;
    `, { paymentRequestId });

    return rows[0] ?? null;
  }

  async paymentTransactionByInvoice(invoiceNo) {
    const rows = await this.query(`
      SELECT TOP (1)
        id,
        invoice_no AS invoiceNo,
        request_id AS requestId,
        workspace_id AS workspaceId,
        amount_cents AS amountCents,
        payment_method AS paymentMethod,
        payment_status AS paymentStatus,
        terminal_response AS terminalResponse
      FROM dbo.member_payment_transactions
      WHERE invoice_no = @invoiceNo
        AND workspace_id = @workspace;
    `, { invoiceNo });

    return rows[0] ?? null;
  }

  async receiptDetails() {
    const [row] = await this.query(`SELECT w.name, s.details_json AS details
      FROM dbo.workspaces w LEFT JOIN dbo.gym_receipt_settings s ON s.workspace_id=w.id
      WHERE w.id=@workspace`);
    return { company: row?.name, ...JSON.parse(row?.details || '{}') };
  }

  async registrationFeeCents() {
    const [row] = await this.query(`SELECT TOP (1) price_cents AS cents FROM dbo.membership_plans
      WHERE workspace_id=@workspace AND is_registration_fee=1 AND is_active=1 AND deleted_at IS NULL
      ORDER BY price_cents,name,id`);
    return Number(row?.cents ?? 0);
  }

  async paymentTransactionsForMember(staffId, requestId, checkoutId = null) {
    return this.query(`
      SELECT TOP (100)
        t.invoice_no AS invoiceNo,
        t.request_id AS requestId,
        t.amount_cents AS amountCents,
        t.payment_method AS paymentMethod,
        t.payment_status AS paymentStatus,
        t.created_at AS createdAt,
        t.updated_at AS updatedAt,
        CASE WHEN ISJSON(t.terminal_response) = 1 THEN JSON_VALUE(t.terminal_response, '$.environment') END AS paymentEnvironment,
        CASE WHEN ISJSON(t.terminal_response) = 1 THEN JSON_QUERY(t.terminal_response, '$.receipt') END AS receiptSnapshot,
        CASE WHEN ISJSON(t.terminal_response) = 1 THEN JSON_VALUE(t.terminal_response, '$.verifiedAt') END AS verifiedAt,
        w.name AS gymName,
        settings.details_json AS receiptSettings,
        CASE WHEN @checkoutId IS NULL THEN sale.receipt_json END AS gymReceipt,
        CASE WHEN @checkoutId IS NULL THEN sale.paid_at END AS gymReceiptPaidAt,
        CASE WHEN @checkoutId IS NULL THEN sale.refunded_at END AS gymReceiptRefundedAt,
        r.full_name AS customerName,
        r.status AS membershipApprovalStatus,
        r.kind,
        p.name AS planName,
        COALESCE(p.duration_value,p.duration_days) AS durationValue,
        p.duration_unit AS durationUnit
      FROM dbo.member_payment_transactions t
      INNER JOIN dbo.member_app_requests r
        ON r.id = t.request_id COLLATE DATABASE_DEFAULT
       AND r.workspace_id = t.workspace_id COLLATE DATABASE_DEFAULT
      INNER JOIN dbo.workspaces w ON w.id=r.workspace_id
      LEFT JOIN dbo.gym_receipt_settings settings ON settings.workspace_id=r.workspace_id
      LEFT JOIN dbo.gym_sales sale ON sale.workspace_id=r.workspace_id AND sale.id=r.id
        AND sale.staff_id=r.staff_id AND sale.source='MEMBERSHIP'
      LEFT JOIN dbo.membership_plans p
        ON p.id = r.plan_id AND p.workspace_id = r.workspace_id
      WHERE t.workspace_id = @workspace
        AND ((@staffId IS NOT NULL AND r.staff_id = @staffId)
          OR (@requestId IS NOT NULL AND r.id = @requestId))
        AND (@checkoutId IS NULL OR (r.id = @checkoutId AND r.kind = 'RENEW'
          AND t.payment_status = 'PAID' AND t.payment_method = 'HITPAY'))
      ORDER BY t.created_at DESC, t.id DESC;
    `, { staffId, requestId, checkoutId });
  }

  async reservePaymentRequest(requestId, invoiceNo) {
    try {
      const rows = await this.query(`
        UPDATE dbo.member_app_requests
        SET updated_at = SYSUTCDATETIME()
        WHERE id = @requestId
          AND workspace_id = @workspace
          AND status = 'PENDING'
          AND kind IN ('REGISTER', 'RENEW')
          AND NOT EXISTS (
            SELECT 1
            FROM dbo.member_payment_transactions
            WHERE request_id = @requestId
              AND workspace_id = @workspace
          );

        SELECT CAST(
          CASE WHEN @@ROWCOUNT = 1 THEN 1 ELSE 0 END
          AS bit
        ) AS reserved;
      `, { requestId, invoiceNo });

      return rows[0]?.reserved === true;
    } catch (error) {
      if (error.number === 2601 || error.number === 2627) {
        return false;
      }
      throw error;
    }
  }

  async updatePaymentTransaction({
    invoiceNo,
    paymentStatus,
    terminalResponse
  }) {
    const rows = await this.query(`
      UPDATE dbo.member_payment_transactions
      SET payment_status = @paymentStatus,
          terminal_response = @terminalResponse,
          updated_at = SYSUTCDATETIME()
      OUTPUT
        inserted.invoice_no AS invoiceNo,
        inserted.request_id AS requestId,
        inserted.amount_cents AS amountCents,
        inserted.payment_status AS paymentStatus
      WHERE invoice_no = @invoiceNo
        AND workspace_id = @workspace
        AND (
          payment_status <> 'PAID'
          OR @paymentStatus = 'PAID'
        );
    `, {
      invoiceNo,
      paymentStatus,
      terminalResponse: terminalResponse == null
        ? null
        : JSON.stringify(terminalResponse)
    });

    return rows[0] ?? null;
  }

  async claimPaymentEmailNotification(invoiceNo, notificationType = 'PAYMENT_SUCCESS') {
    const rows = await this.query(`
      SET XACT_ABORT ON;
      BEGIN TRANSACTION;
      IF NOT EXISTS (SELECT 1 FROM dbo.member_payment_email_notifications WITH (UPDLOCK, HOLDLOCK)
        WHERE workspace_id=@workspace AND invoice_no=@invoiceNo AND notification_type=@notificationType)
      INSERT INTO dbo.member_payment_email_notifications
        (workspace_id, invoice_no, notification_type, status, attempts, created_at, updated_at)
      VALUES (@workspace, @invoiceNo, @notificationType, 'PENDING', 0, SYSUTCDATETIME(), SYSUTCDATETIME());
      UPDATE dbo.member_payment_email_notifications
      SET status='SENDING', attempts=attempts+1, last_error=NULL,
          sent_at=NULL, updated_at=SYSUTCDATETIME()
      OUTPUT CAST(1 AS bit) AS claimed
      WHERE workspace_id=@workspace AND invoice_no=@invoiceNo AND notification_type=@notificationType
        AND (
          (status IN ('PENDING','FAILED') AND created_at >= DATEADD(hour,-24,SYSUTCDATETIME()))
          OR (status='SENDING'
              AND updated_at < DATEADD(minute,-15,SYSUTCDATETIME())
              AND updated_at >= DATEADD(hour,-24,SYSUTCDATETIME()))
        );
      COMMIT TRANSACTION;
    `, { invoiceNo, notificationType });
    return rows[0]?.claimed === true;
  }

  async completePaymentEmailNotification(invoiceNo, notificationType, status, errorMessage = null) {
    await this.query(`
      UPDATE dbo.member_payment_email_notifications
      SET status=@status, last_error=@errorMessage,
          sent_at=CASE WHEN @status='SENT' THEN SYSUTCDATETIME() ELSE sent_at END,
          updated_at=SYSUTCDATETIME()
      WHERE workspace_id=@workspace AND invoice_no=@invoiceNo AND notification_type=@notificationType;
    `, { invoiceNo, notificationType, status, errorMessage });
  }

  async activatePaidRenewal(requestId, receiptKey) {
    return this.transaction(async (repo) => {
      const rows = await repo.query(`
        SET NOCOUNT ON;

        DECLARE @now datetime2 = SYSUTCDATETIME();
        DECLARE @requestFound bit = 0;

        -- Lock the pending renewal request.
        SELECT @requestFound = 1
        FROM dbo.member_app_requests WITH (UPDLOCK, HOLDLOCK)
        WHERE id = @requestId
          AND workspace_id = @workspace
          AND kind = 'RENEW'
          AND status = 'PENDING';

        IF @requestFound = 0
        BEGIN
          SELECT CAST(0 AS bit) AS activated;
          RETURN;
        END;

        UPDATE m
        SET plan_id = r.plan_id,
            valid_end = DATEADD(
              month,
              CASE WHEN UPPER(p.duration_unit) = 'MONTHS'
                THEN COALESCE(p.duration_value, p.duration_days, 0)
                ELSE 0 END,
              DATEADD(
                day,
                CASE WHEN UPPER(p.duration_unit) = 'DAYS'
                  THEN COALESCE(p.duration_value, p.duration_days, 0)
                  ELSE 0 END,
                CASE WHEN m.valid_end > @now THEN m.valid_end ELSE @now END
              )
            ),
            status = 'ACTIVE',
            registration_paid = 1,
            updated_at = @now
        FROM dbo.memberships m
        INNER JOIN dbo.member_app_requests r
          ON r.staff_id = m.staff_id
        INNER JOIN dbo.isapi_staff s
          ON s.id = m.staff_id
         AND s.workspace_id = r.workspace_id
        INNER JOIN dbo.membership_plans p
          ON p.id = r.plan_id
         AND p.workspace_id = r.workspace_id
        WHERE r.id = @requestId
          AND r.workspace_id = @workspace
          AND r.kind = 'RENEW'
          AND r.status = 'PENDING'
          AND p.is_active = 1
          AND p.deleted_at IS NULL;

        IF @@ROWCOUNT = 0
          THROW 50004, 'Existing membership renewal could not be activated.', 1;

        UPDATE dbo.member_app_requests
        SET status = 'APPROVED',
            receipt_key = @receiptKey,
            reviewed_at = @now,
            updated_at = @now
        WHERE id = @requestId
          AND workspace_id = @workspace
          AND kind = 'RENEW'
          AND status = 'PENDING';

        IF @@ROWCOUNT = 0
          THROW 50005, 'Renewal request status could not be updated.', 1;

        SELECT CAST(1 AS bit) AS activated;
      `, { requestId, receiptKey });

      return rows[0]?.activated === true;
    });
  }
}
