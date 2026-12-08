/**
 * NEXORA ERP — Versioned PostgreSQL Schema Migrations
 *
 * Strict Rules:
 * - PostgreSQL ONLY.
 * - DDL-only & safe non-destructive backfills (NO seed data, NO dummy/sample records).
 * - Every migration is idempotent (compatible with existing `npm run db:init` installations).
 * - Never drops, truncates, or overwrites existing production tables or records.
 */

export interface MigrationDefinition {
  version: string;
  name: string;
  description: string;
  /**
   * Ordered list of idempotent SQL statements executed inside a single transaction.
   */
  statements: string[];
}

export const NEXORA_MIGRATIONS: MigrationDefinition[] = [
  {
    version: '001_core_erp_and_pg_only_state',
    name: 'Core ERP Schema & PostgreSQL-Only State Persistence',
    description:
      'Ensures PostgreSQL-only state persistence table, security/audit/backup base tables, and all 10 ERP module tables (Suppliers, Inventory, Purchasing, Warehouses, Goods Receiving, Stock, Products/BOM, Production, Product Readiness) exist without inserting any seed data.',
    statements: [
      `CREATE TABLE IF NOT EXISTS nexora_app_state (
        state_key VARCHAR(120) PRIMARY KEY,
        state_data JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS nexora_security_state (
        state_key VARCHAR(120) PRIMARY KEY,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        role VARCHAR(50) NOT NULL DEFAULT 'user',
        first_name VARCHAR(100),
        last_name VARCHAR(100),
        full_name VARCHAR(255),
        department VARCHAR(100),
        designation VARCHAR(100),
        phone VARCHAR(50),
        employee_id VARCHAR(50) UNIQUE,
        is_active BOOLEAN DEFAULT TRUE,
        is_locked BOOLEAN DEFAULT FALSE,
        failed_login_attempts INT DEFAULT 0,
        last_login TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS departments (
        id SERIAL PRIMARY KEY,
        code VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(150) UNIQUE NOT NULL,
        description TEXT DEFAULT '',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS roles (
        id SERIAL PRIMARY KEY,
        code VARCHAR(80) UNIQUE NOT NULL,
        name VARCHAR(150) NOT NULL,
        description TEXT DEFAULT '',
        is_system BOOLEAN NOT NULL DEFAULT FALSE,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS permissions (
        code VARCHAR(120) PRIMARY KEY,
        name VARCHAR(200) NOT NULL,
        module VARCHAR(100) NOT NULL,
        category VARCHAR(40) NOT NULL DEFAULT 'action'
      )`,
      `CREATE TABLE IF NOT EXISTS role_permissions (
        role_code VARCHAR(80) NOT NULL,
        permission_code VARCHAR(120) NOT NULL,
        PRIMARY KEY (role_code, permission_code)
      )`,
      `CREATE TABLE IF NOT EXISTS system_settings (
        setting_key VARCHAR(120) PRIMARY KEY,
        category VARCHAR(80) NOT NULL,
        value_json JSONB NOT NULL,
        updated_by VARCHAR(255),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS performance_employees (
        id SERIAL PRIMARY KEY,
        emp_id VARCHAR(50) UNIQUE NOT NULL,
        first_name VARCHAR(100) NOT NULL,
        last_name VARCHAR(100) NOT NULL,
        password_hash TEXT,
        login_enabled BOOLEAN DEFAULT FALSE,
        department VARCHAR(100),
        designation VARCHAR(100),
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_by VARCHAR(100)
      )`,
      `CREATE TABLE IF NOT EXISTS employee_performance_events (
        id SERIAL PRIMARY KEY,
        emp_id VARCHAR(50) NOT NULL,
        event_timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        source VARCHAR(20) NOT NULL DEFAULT 'HARDWARE',
        device_id VARCHAR(100),
        idempotency_key VARCHAR(150) UNIQUE,
        recorded_by_user_id INT,
        notes TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS work_completion_events (
        id SERIAL PRIMARY KEY,
        employee_id INT NOT NULL,
        event_timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        source VARCHAR(20) NOT NULL DEFAULT 'HARDWARE',
        device_id VARCHAR(100),
        idempotency_key VARCHAR(150) UNIQUE,
        recorded_by_user_id INT,
        notes TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS suppliers (
        id SERIAL PRIMARY KEY,
        supplier_code VARCHAR(50) UNIQUE NOT NULL,
        supplier_name VARCHAR(255) NOT NULL,
        contact_person VARCHAR(150),
        email VARCHAR(255),
        phone VARCHAR(50),
        alternate_phone VARCHAR(50),
        address TEXT,
        city VARCHAR(100),
        state VARCHAR(100),
        country VARCHAR(100) DEFAULT 'India',
        gst_number VARCHAR(50),
        payment_terms VARCHAR(100),
        status VARCHAR(30) NOT NULL DEFAULT 'Active',
        notes TEXT,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by VARCHAR(100),
        updated_by VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS supplier_contacts (
        id SERIAL PRIMARY KEY,
        supplier_id INT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
        contact_name VARCHAR(150) NOT NULL,
        designation VARCHAR(120),
        email VARCHAR(255),
        phone VARCHAR(50),
        is_primary BOOLEAN NOT NULL DEFAULT FALSE,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS supplier_agreements (
        id SERIAL PRIMARY KEY,
        supplier_id INT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
        agreement_number VARCHAR(100) UNIQUE NOT NULL,
        title VARCHAR(255) NOT NULL,
        start_date DATE NOT NULL,
        end_date DATE,
        payment_terms VARCHAR(120),
        credit_limit NUMERIC(14, 2) NOT NULL DEFAULT 0,
        status VARCHAR(40) NOT NULL DEFAULT 'Active',
        terms_summary TEXT,
        created_by VARCHAR(150),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS supplier_history (
        id SERIAL PRIMARY KEY,
        supplier_id INT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
        event_type VARCHAR(60) NOT NULL,
        reference_code VARCHAR(100),
        summary TEXT NOT NULL,
        performed_by VARCHAR(150),
        event_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS warehouses (
        id SERIAL PRIMARY KEY,
        warehouse_code VARCHAR(50) UNIQUE NOT NULL,
        warehouse_name VARCHAR(200) NOT NULL,
        location VARCHAR(255),
        address TEXT,
        manager_name VARCHAR(150),
        contact_phone VARCHAR(50),
        is_default BOOLEAN NOT NULL DEFAULT FALSE,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by VARCHAR(150),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS warehouse_locations (
        id SERIAL PRIMARY KEY,
        warehouse_id INT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
        location_code VARCHAR(80) NOT NULL,
        zone VARCHAR(80),
        rack VARCHAR(80),
        bin VARCHAR(80),
        capacity NUMERIC(14, 3) NOT NULL DEFAULT 0,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (warehouse_id, location_code)
      )`,
      `CREATE TABLE IF NOT EXISTS inventory_items (
        id SERIAL PRIMARY KEY,
        item_code VARCHAR(50) UNIQUE NOT NULL,
        sku VARCHAR(100) UNIQUE,
        item_name VARCHAR(255) NOT NULL,
        item_type VARCHAR(40) NOT NULL DEFAULT 'raw_material',
        category_id INT,
        category_name VARCHAR(150),
        unit_id INT,
        unit_name VARCHAR(50) DEFAULT 'PCS',
        description TEXT,
        current_stock NUMERIC(14, 3) NOT NULL DEFAULT 0,
        reorder_level NUMERIC(14, 3) NOT NULL DEFAULT 10,
        min_stock_level NUMERIC(14, 3) NOT NULL DEFAULT 0,
        max_stock_level NUMERIC(14, 3) NOT NULL DEFAULT 1000,
        standard_cost NUMERIC(14, 2) NOT NULL DEFAULT 0,
        preferred_supplier_id INT,
        warehouse_id INT,
        location_bin VARCHAR(100),
        status VARCHAR(30) NOT NULL DEFAULT 'Active',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by VARCHAR(100),
        updated_by VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS item_type VARCHAR(40) NOT NULL DEFAULT 'raw_material'`,
      `CREATE TABLE IF NOT EXISTS stock_movements (
        id SERIAL PRIMARY KEY,
        item_id INT NOT NULL,
        warehouse_id INT,
        movement_type VARCHAR(30) NOT NULL,
        quantity NUMERIC(14, 3) NOT NULL,
        previous_stock NUMERIC(14, 3) NOT NULL DEFAULT 0,
        new_stock NUMERIC(14, 3) NOT NULL DEFAULT 0,
        unit_cost NUMERIC(14, 2) NOT NULL DEFAULT 0,
        reference_type VARCHAR(50),
        reference_number VARCHAR(100),
        supplier_id INT,
        notes TEXT,
        performed_by VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS purchase_requests (
        id SERIAL PRIMARY KEY,
        pr_number VARCHAR(60) UNIQUE NOT NULL,
        item_id INT NOT NULL,
        supplier_id INT,
        requested_qty NUMERIC(14, 3) NOT NULL,
        estimated_unit_price NUMERIC(14, 2) DEFAULT 0,
        expected_delivery_date DATE,
        status VARCHAR(40) NOT NULL DEFAULT 'Pending Approval',
        priority VARCHAR(20) NOT NULL DEFAULT 'Medium',
        requested_by VARCHAR(150),
        approved_by VARCHAR(150),
        approved_at TIMESTAMP,
        notes TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS purchase_orders (
        id SERIAL PRIMARY KEY,
        po_number VARCHAR(60) UNIQUE NOT NULL,
        purchase_request_id INT REFERENCES purchase_requests(id) ON DELETE SET NULL,
        supplier_id INT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
        warehouse_id INT REFERENCES warehouses(id) ON DELETE SET NULL,
        order_date DATE NOT NULL DEFAULT CURRENT_DATE,
        expected_delivery_date DATE,
        status VARCHAR(40) NOT NULL DEFAULT 'Draft',
        total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
        currency VARCHAR(10) NOT NULL DEFAULT 'INR',
        payment_terms VARCHAR(120),
        notes TEXT,
        created_by VARCHAR(150),
        approved_by VARCHAR(150),
        approved_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS purchase_order_items (
        id SERIAL PRIMARY KEY,
        purchase_order_id INT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
        item_id INT NOT NULL REFERENCES inventory_items(id) ON DELETE RESTRICT,
        ordered_qty NUMERIC(14, 3) NOT NULL,
        received_qty NUMERIC(14, 3) NOT NULL DEFAULT 0,
        unit_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
        line_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
        notes TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS goods_receipt_notes (
        id SERIAL PRIMARY KEY,
        grn_number VARCHAR(60) UNIQUE NOT NULL,
        purchase_order_id INT REFERENCES purchase_orders(id) ON DELETE SET NULL,
        supplier_id INT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
        warehouse_id INT REFERENCES warehouses(id) ON DELETE SET NULL,
        received_date DATE NOT NULL DEFAULT CURRENT_DATE,
        invoice_number VARCHAR(100),
        vehicle_number VARCHAR(60),
        status VARCHAR(40) NOT NULL DEFAULT 'Received',
        qc_status VARCHAR(40) NOT NULL DEFAULT 'Pending',
        received_by VARCHAR(150),
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS grn_items (
        id SERIAL PRIMARY KEY,
        grn_id INT NOT NULL REFERENCES goods_receipt_notes(id) ON DELETE CASCADE,
        po_item_id INT REFERENCES purchase_order_items(id) ON DELETE SET NULL,
        item_id INT NOT NULL REFERENCES inventory_items(id) ON DELETE RESTRICT,
        expected_qty NUMERIC(14, 3) NOT NULL DEFAULT 0,
        received_qty NUMERIC(14, 3) NOT NULL,
        accepted_qty NUMERIC(14, 3) NOT NULL DEFAULT 0,
        rejected_qty NUMERIC(14, 3) NOT NULL DEFAULT 0,
        unit_cost NUMERIC(14, 2) NOT NULL DEFAULT 0,
        batch_number VARCHAR(80),
        notes TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS grn_quality_checks (
        id SERIAL PRIMARY KEY,
        grn_id INT NOT NULL REFERENCES goods_receipt_notes(id) ON DELETE CASCADE,
        grn_item_id INT REFERENCES grn_items(id) ON DELETE CASCADE,
        inspector_name VARCHAR(150) NOT NULL,
        inspected_qty NUMERIC(14, 3) NOT NULL,
        passed_qty NUMERIC(14, 3) NOT NULL,
        failed_qty NUMERIC(14, 3) NOT NULL DEFAULT 0,
        result VARCHAR(30) NOT NULL DEFAULT 'Passed',
        defect_notes TEXT,
        checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS products (
        id SERIAL PRIMARY KEY,
        product_code VARCHAR(60) UNIQUE NOT NULL,
        sku VARCHAR(100) UNIQUE,
        product_name VARCHAR(255) NOT NULL,
        category VARCHAR(120),
        unit_name VARCHAR(40) NOT NULL DEFAULT 'PCS',
        standard_cost NUMERIC(14, 2) NOT NULL DEFAULT 0,
        selling_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
        finished_goods_item_id INT REFERENCES inventory_items(id) ON DELETE SET NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'Active',
        description TEXT,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by VARCHAR(150),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS product_components (
        id SERIAL PRIMARY KEY,
        component_code VARCHAR(60) UNIQUE NOT NULL,
        component_name VARCHAR(255) NOT NULL,
        inventory_item_id INT REFERENCES inventory_items(id) ON DELETE SET NULL,
        unit_name VARCHAR(40) NOT NULL DEFAULT 'PCS',
        unit_cost NUMERIC(14, 2) NOT NULL DEFAULT 0,
        specifications TEXT,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by VARCHAR(150),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS bom_headers (
        id SERIAL PRIMARY KEY,
        bom_code VARCHAR(60) UNIQUE NOT NULL,
        product_id INT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        version VARCHAR(30) NOT NULL DEFAULT 'v1.0',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        notes TEXT,
        created_by VARCHAR(150),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS bom_items (
        id SERIAL PRIMARY KEY,
        bom_id INT NOT NULL REFERENCES bom_headers(id) ON DELETE CASCADE,
        component_id INT REFERENCES product_components(id) ON DELETE SET NULL,
        inventory_item_id INT REFERENCES inventory_items(id) ON DELETE SET NULL,
        quantity_per_unit NUMERIC(14, 4) NOT NULL,
        unit_name VARCHAR(40) NOT NULL DEFAULT 'PCS',
        scrap_percent NUMERIC(6, 2) NOT NULL DEFAULT 0,
        notes TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS work_orders (
        id SERIAL PRIMARY KEY,
        work_order_number VARCHAR(60) UNIQUE NOT NULL,
        product_id INT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        bom_id INT REFERENCES bom_headers(id) ON DELETE SET NULL,
        warehouse_id INT REFERENCES warehouses(id) ON DELETE SET NULL,
        planned_qty NUMERIC(14, 3) NOT NULL,
        completed_qty NUMERIC(14, 3) NOT NULL DEFAULT 0,
        rejected_qty NUMERIC(14, 3) NOT NULL DEFAULT 0,
        priority VARCHAR(20) NOT NULL DEFAULT 'Medium',
        status VARCHAR(30) NOT NULL DEFAULT 'Planned',
        scheduled_start_date DATE,
        scheduled_end_date DATE,
        actual_start_at TIMESTAMPTZ,
        actual_end_at TIMESTAMPTZ,
        assigned_team VARCHAR(120),
        notes TEXT,
        created_by VARCHAR(150),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS production_progress_logs (
        id SERIAL PRIMARY KEY,
        work_order_id INT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
        stage_name VARCHAR(120) NOT NULL,
        team_name VARCHAR(120),
        produced_qty NUMERIC(14, 3) NOT NULL DEFAULT 0,
        rejected_qty NUMERIC(14, 3) NOT NULL DEFAULT 0,
        recorded_by VARCHAR(150),
        notes TEXT,
        logged_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS production_teams (
        id SERIAL PRIMARY KEY,
        team_code VARCHAR(50) UNIQUE NOT NULL,
        team_name VARCHAR(150) UNIQUE NOT NULL,
        department VARCHAR(120),
        lead_name VARCHAR(150),
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS product_readiness_tracking (
        id SERIAL PRIMARY KEY,
        work_order_id INT REFERENCES work_orders(id) ON DELETE CASCADE,
        product_id INT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        team_id INT NOT NULL REFERENCES production_teams(id) ON DELETE RESTRICT,
        stage_name VARCHAR(120) NOT NULL,
        target_qty NUMERIC(14, 3) NOT NULL DEFAULT 0,
        completed_qty NUMERIC(14, 3) NOT NULL DEFAULT 0,
        completion_percent NUMERIC(5, 2) NOT NULL DEFAULT 0,
        status VARCHAR(30) NOT NULL DEFAULT 'Not Started',
        updated_by VARCHAR(150),
        notes TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS user_sessions (
        id BIGSERIAL PRIMARY KEY,
        session_id VARCHAR(128) UNIQUE NOT NULL,
        user_id INT NOT NULL,
        username VARCHAR(255),
        user_email VARCHAR(255),
        user_role VARCHAR(100),
        access_jti VARCHAR(128) UNIQUE NOT NULL,
        refresh_token_hash VARCHAR(128),
        previous_refresh_hash VARCHAR(128),
        device_id VARCHAR(128),
        device_name VARCHAR(255),
        device_type VARCHAR(64),
        os_name VARCHAR(100),
        browser_name VARCHAR(100),
        ip_address VARCHAR(64) NOT NULL DEFAULT 'unknown',
        user_agent TEXT,
        client_source VARCHAR(32) NOT NULL DEFAULT 'browser_reported',
        status VARCHAR(32) NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ,
        refresh_expires_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ,
        revoked_by INT,
        revoke_reason VARCHAR(255)
      )`,
      `CREATE TABLE IF NOT EXISTS user_login_history (
        id BIGSERIAL PRIMARY KEY,
        user_id INT,
        email_attempted VARCHAR(255) NOT NULL,
        role VARCHAR(50),
        outcome VARCHAR(30) NOT NULL,
        failure_reason TEXT,
        ip_address VARCHAR(64),
        user_agent TEXT,
        browser_name VARCHAR(80),
        os_name VARCHAR(80),
        device_type VARCHAR(30),
        device_fingerprint VARCHAR(128),
        geo_location VARCHAR(120),
        is_new_device BOOLEAN DEFAULT FALSE,
        is_suspicious BOOLEAN DEFAULT FALSE,
        risk_score INT DEFAULT 0,
        attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS user_activity_logs (
        id BIGSERIAL PRIMARY KEY,
        event_uid VARCHAR(64) UNIQUE NOT NULL,
        user_id INT,
        user_email VARCHAR(255),
        user_role VARCHAR(50),
        session_id VARCHAR(64),
        module VARCHAR(80) NOT NULL,
        action VARCHAR(80) NOT NULL,
        entity_type VARCHAR(80),
        entity_id VARCHAR(120),
        http_method VARCHAR(10),
        endpoint VARCHAR(255),
        status_code INT,
        ip_address VARCHAR(64),
        user_agent TEXT,
        device_fingerprint VARCHAR(128),
        old_values JSONB,
        new_values JSONB,
        summary TEXT,
        severity VARCHAR(20) NOT NULL DEFAULT 'info',
        previous_hash VARCHAR(64) NOT NULL,
        event_hash VARCHAR(64) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS security_alerts (
        id BIGSERIAL PRIMARY KEY,
        alert_uid VARCHAR(64) UNIQUE NOT NULL,
        alert_type VARCHAR(80) NOT NULL,
        severity VARCHAR(20) NOT NULL DEFAULT 'medium',
        title VARCHAR(255) NOT NULL,
        description TEXT NOT NULL,
        user_id INT,
        user_email VARCHAR(255),
        ip_address VARCHAR(64),
        endpoint VARCHAR(255),
        metadata JSONB,
        status VARCHAR(30) NOT NULL DEFAULT 'open',
        resolved_by VARCHAR(255),
        resolved_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS database_backup_history (
        id BIGSERIAL PRIMARY KEY,
        backup_uid VARCHAR(64) UNIQUE NOT NULL,
        backup_type VARCHAR(30) NOT NULL DEFAULT 'manual',
        storage_path TEXT NOT NULL,
        file_name VARCHAR(255) NOT NULL,
        encrypted BOOLEAN NOT NULL DEFAULT TRUE,
        encryption_algo VARCHAR(40) NOT NULL DEFAULT 'aes-256-gcm',
        file_size_bytes BIGINT NOT NULL DEFAULT 0,
        checksum_sha256 VARCHAR(64) NOT NULL,
        pg_status VARCHAR(40) NOT NULL DEFAULT 'completed',
        json_store_status VARCHAR(40) NOT NULL DEFAULT 'removed',
        status VARCHAR(30) NOT NULL DEFAULT 'completed',
        verified BOOLEAN NOT NULL DEFAULT FALSE,
        verified_at TIMESTAMPTZ,
        initiated_by VARCHAR(255) NOT NULL DEFAULT 'system',
        notes TEXT,
        error_message TEXT,
        duration_ms INT DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
    ],
  },
  {
    version: '002_performance_employee_enhancements',
    name: 'Performance Employee Registration Enhancements',
    description:
      'Adds hardware_id, employee_type, department_id FK, and role_id FK to performance_employees with active hardware uniqueness, employee_type CHECK constraint, and safe non-destructive department_id backfill.',
    statements: [
      `ALTER TABLE performance_employees ADD COLUMN IF NOT EXISTS hardware_id VARCHAR(100)`,
      `ALTER TABLE performance_employees ADD COLUMN IF NOT EXISTS employee_type VARCHAR(32) NOT NULL DEFAULT 'full_time'`,
      `ALTER TABLE performance_employees ADD COLUMN IF NOT EXISTS department_id INT`,
      `ALTER TABLE performance_employees ADD COLUMN IF NOT EXISTS role_id INT`,
      // Enforce allowed employee_type values safely if constraint does not exist yet
      `DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'chk_performance_employees_employee_type'
            AND conrelid = 'performance_employees'::regclass
        ) THEN
          ALTER TABLE performance_employees
            ADD CONSTRAINT chk_performance_employees_employee_type
            CHECK (employee_type IN ('full_time', 'training', 'third_party'));
        END IF;
      END $$;`,
      // Foreign key to departments(id)
      `DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'fk_performance_employees_department_id'
            AND conrelid = 'performance_employees'::regclass
        ) THEN
          ALTER TABLE performance_employees
            ADD CONSTRAINT fk_performance_employees_department_id
            FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL;
        END IF;
      END $$;`,
      // Foreign key to roles(id)
      `DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'fk_performance_employees_role_id'
            AND conrelid = 'performance_employees'::regclass
        ) THEN
          ALTER TABLE performance_employees
            ADD CONSTRAINT fk_performance_employees_role_id
            FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE SET NULL;
        END IF;
      END $$;`,
      // Prevent assigning the same hardware device ID to multiple active employees
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_performance_employees_active_hardware_id
        ON performance_employees (UPPER(TRIM(hardware_id)))
        WHERE is_active = TRUE AND hardware_id IS NOT NULL AND TRIM(hardware_id) <> ''`,
      `CREATE INDEX IF NOT EXISTS idx_performance_employees_department_id
        ON performance_employees (department_id)`,
      `CREATE INDEX IF NOT EXISTS idx_performance_employees_role_id
        ON performance_employees (role_id)`,
      `CREATE INDEX IF NOT EXISTS idx_performance_employees_employee_type
        ON performance_employees (employee_type)`,
      // Safe non-destructive backfill for existing employees whose department text matches an existing department
      `UPDATE performance_employees pe
       SET department_id = d.id
       FROM departments d
       WHERE pe.department_id IS NULL
         AND pe.department IS NOT NULL
         AND LOWER(TRIM(pe.department)) = LOWER(TRIM(d.name))`,
      // Safe non-destructive backfill for existing employees whose designation text matches an existing role
      `UPDATE performance_employees pe
       SET role_id = r.id
       FROM roles r
       WHERE pe.role_id IS NULL
         AND pe.designation IS NOT NULL
         AND (LOWER(TRIM(pe.designation)) = LOWER(TRIM(r.name)) OR LOWER(TRIM(pe.designation)) = LOWER(TRIM(r.code)))`,
    ],
  },
  {
    version: '003_backup_scheduler_and_restore_management',
    name: 'PostgreSQL Backup Multi-Scheduler & Back Office Restore Management',
    description:
      'Creates backup_schedulers, backup_execution_history, backup_scheduler_audit_history, and database_restore_history tables with integrity constraints and indexes.',
    statements: [
      `CREATE TABLE IF NOT EXISTS backup_schedulers (
        id SERIAL PRIMARY KEY,
        name VARCHAR(160) NOT NULL,
        description TEXT DEFAULT '',
        frequency VARCHAR(20) NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly')),
        selected_days INT[] DEFAULT NULL,
        monthly_day INT DEFAULT NULL CHECK (monthly_day IS NULL OR (monthly_day >= 1 AND monthly_day <= 31)),
        scheduled_time VARCHAR(8) NOT NULL DEFAULT '02:00',
        timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
        backup_type VARCHAR(20) NOT NULL DEFAULT 'full' CHECK (backup_type IN ('full')),
        destination_ref VARCHAR(255) NOT NULL DEFAULT 'local_encrypted_vault',
        retention_days INT NOT NULL DEFAULT 30 CHECK (retention_days >= 1 AND retention_days <= 3650),
        is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        next_run_at TIMESTAMPTZ,
        last_run_at TIMESTAMPTZ,
        last_status VARCHAR(30) NOT NULL DEFAULT 'never_run',
        last_error TEXT,
        created_by INT,
        created_by_email VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_by INT,
        updated_by_email VARCHAR(255),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        deleted_at TIMESTAMPTZ DEFAULT NULL
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_backup_schedulers_active_name
        ON backup_schedulers (LOWER(TRIM(name)))
        WHERE deleted_at IS NULL`,
      `CREATE INDEX IF NOT EXISTS idx_backup_schedulers_due
        ON backup_schedulers (is_enabled, next_run_at)
        WHERE deleted_at IS NULL`,
      `CREATE TABLE IF NOT EXISTS backup_execution_history (
        id BIGSERIAL PRIMARY KEY,
        backup_uid VARCHAR(64) UNIQUE NOT NULL,
        scheduler_id INT REFERENCES backup_schedulers(id) ON DELETE SET NULL,
        scheduler_name VARCHAR(160),
        execution_type VARCHAR(30) NOT NULL CHECK (execution_type IN ('automatic', 'manual', 'pre_restore', 'cli')),
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        completed_at TIMESTAMPTZ,
        duration_ms INT NOT NULL DEFAULT 0,
        destination_ref VARCHAR(255) NOT NULL DEFAULT 'local_encrypted_vault',
        archive_identifier VARCHAR(255) NOT NULL,
        file_name VARCHAR(255) NOT NULL,
        storage_path TEXT NOT NULL,
        file_size_bytes BIGINT NOT NULL DEFAULT 0,
        pg_version VARCHAR(120),
        database_name VARCHAR(120),
        checksum_sha256 VARCHAR(64) NOT NULL,
        verification_status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'failed', 'missing', 'corrupted')),
        execution_status VARCHAR(30) NOT NULL DEFAULT 'running' CHECK (execution_status IN ('running', 'completed', 'failed', 'skipped')),
        initiated_by INT,
        initiated_by_email VARCHAR(255) NOT NULL DEFAULT 'system',
        is_protected_recovery BOOLEAN NOT NULL DEFAULT FALSE,
        error_details TEXT,
        notes TEXT,
        metadata JSONB DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_backup_execution_history_scheduler
        ON backup_execution_history (scheduler_id, started_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_backup_execution_history_status
        ON backup_execution_history (execution_status, verification_status, started_at DESC)`,
      `CREATE TABLE IF NOT EXISTS backup_scheduler_audit_history (
        id BIGSERIAL PRIMARY KEY,
        scheduler_id INT REFERENCES backup_schedulers(id) ON DELETE SET NULL,
        scheduler_name VARCHAR(160) NOT NULL,
        action VARCHAR(30) NOT NULL CHECK (action IN ('CREATED', 'UPDATED', 'ENABLED', 'DISABLED', 'DELETED', 'TRIGGERED_NOW')),
        previous_config JSONB,
        new_config JSONB,
        performed_by INT,
        performed_by_email VARCHAR(255) NOT NULL,
        performed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_backup_scheduler_audit_scheduler
        ON backup_scheduler_audit_history (scheduler_id, performed_at DESC)`,
      `CREATE TABLE IF NOT EXISTS database_restore_history (
        id BIGSERIAL PRIMARY KEY,
        restore_uid VARCHAR(64) UNIQUE NOT NULL,
        backup_uid VARCHAR(64) NOT NULL,
        backup_created_at TIMESTAMPTZ,
        restore_mode VARCHAR(20) NOT NULL CHECK (restore_mode IN ('isolated', 'production')),
        target_database_name VARCHAR(120) NOT NULL,
        initiated_by INT,
        initiated_by_email VARCHAR(255) NOT NULL,
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        completed_at TIMESTAMPTZ,
        duration_ms INT NOT NULL DEFAULT 0,
        pre_restore_backup_uid VARCHAR(64),
        verification_status VARCHAR(30) NOT NULL DEFAULT 'pending',
        restore_status VARCHAR(40) NOT NULL DEFAULT 'pending' CHECK (
          restore_status IN (
            'pending',
            'validating',
            'creating_recovery_backup',
            'preparing_database',
            'maintenance_mode',
            'restoring',
            'verifying',
            'completed',
            'failed',
            'recovery_required'
          )
        ),
        error_details TEXT,
        recovery_action_status VARCHAR(60),
        metadata JSONB DEFAULT '{}'::jsonb
      )`,
      `CREATE INDEX IF NOT EXISTS idx_database_restore_history_started
        ON database_restore_history (started_at DESC)`,
    ],
  },
  {
    version: '004_operation_performance_and_production_readiness',
    name: 'Operation-Based Employee Performance, Quality, WIP Readiness, Forecasting & Rewards Engine',
    description:
      'Adds normalised PostgreSQL tables for Operation Master, effective-dated standard time history, Product Operation Structure, Shifts, Employee Operation Assignments, Hardware Production Events & Exception Queue, Task Time Sessions, Quality/Rework Inspections, WIP Quantity Transactions, Production Assembly Records, Authorised Downtime, Performance Scoring Policies, Employee Rewards, and Manufacturing Audit Logs. Zero seed or dummy data.',
    statements: [
      // Ensure products and work_orders compatibility columns exist safely across legacy and migrated schemas
      `ALTER TABLE products ADD COLUMN IF NOT EXISTS name VARCHAR(255)`,
      `ALTER TABLE products ADD COLUMN IF NOT EXISTS product_name VARCHAR(255)`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS wo_number VARCHAR(100)`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS work_order_number VARCHAR(100)`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS planned_quantity NUMERIC(14, 3)`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS planned_qty NUMERIC(14, 3)`,

      // 1. Operation Master
      `CREATE TABLE IF NOT EXISTS manufacturing_operations (
        id SERIAL PRIMARY KEY,
        operation_code VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(180) NOT NULL,
        department_id INT REFERENCES departments(id) ON DELETE SET NULL,
        department_name VARCHAR(150),
        description TEXT DEFAULT '',
        uom VARCHAR(40) NOT NULL DEFAULT 'Piece',
        standard_time_minutes NUMERIC(10, 4) NOT NULL CHECK (standard_time_minutes > 0),
        time_unit VARCHAR(20) NOT NULL DEFAULT 'Minutes' CHECK (time_unit IN ('Minutes')),
        quality_requirements TEXT DEFAULT '',
        is_assembly_operation BOOLEAN NOT NULL DEFAULT FALSE,
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_by VARCHAR(255),
        updated_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_manufacturing_operations_name_dept
        ON manufacturing_operations (LOWER(TRIM(name)), COALESCE(department_id, 0))`,
      `CREATE INDEX IF NOT EXISTS idx_manufacturing_operations_status
        ON manufacturing_operations (status, department_id)`,

      // 2. Effective-dated Standard Time Version History (preserves historical performance accuracy)
      `CREATE TABLE IF NOT EXISTS operation_standard_history (
        id BIGSERIAL PRIMARY KEY,
        operation_id INT NOT NULL REFERENCES manufacturing_operations(id) ON DELETE CASCADE,
        product_id INT REFERENCES products(id) ON DELETE CASCADE,
        version_number INT NOT NULL DEFAULT 1,
        standard_time_minutes NUMERIC(10, 4) NOT NULL CHECK (standard_time_minutes > 0),
        uom VARCHAR(40) NOT NULL DEFAULT 'Piece',
        effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        effective_to TIMESTAMPTZ DEFAULT NULL,
        changed_by VARCHAR(255) NOT NULL,
        change_reason TEXT DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_op_std_history_lookup
        ON operation_standard_history (operation_id, COALESCE(product_id, 0), effective_from DESC)`,

      // 3. Product Operation Structure (configurable components & operations per finished toy model)
      `CREATE TABLE IF NOT EXISTS product_operation_structures (
        id SERIAL PRIMARY KEY,
        product_id INT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        operation_id INT NOT NULL REFERENCES manufacturing_operations(id) ON DELETE RESTRICT,
        component_name VARCHAR(180) NOT NULL,
        required_qty_per_unit NUMERIC(12, 4) NOT NULL CHECK (required_qty_per_unit > 0),
        standard_time_override_minutes NUMERIC(10, 4) CHECK (standard_time_override_minutes IS NULL OR standard_time_override_minutes > 0),
        sequence_order INT NOT NULL DEFAULT 1 CHECK (sequence_order >= 1),
        is_mandatory BOOLEAN NOT NULL DEFAULT TRUE,
        is_assembly_stage BOOLEAN NOT NULL DEFAULT FALSE,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        notes TEXT DEFAULT '',
        created_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (product_id, operation_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_prod_op_struct_product
        ON product_operation_structures (product_id, is_active, sequence_order)`,

      // 4. Configurable Shifts (never assume hardcoded 480 minutes)
      `CREATE TABLE IF NOT EXISTS manufacturing_shifts (
        id SERIAL PRIMARY KEY,
        shift_code VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(120) UNIQUE NOT NULL,
        start_time VARCHAR(8) NOT NULL,
        end_time VARCHAR(8) NOT NULL,
        gross_minutes INT NOT NULL CHECK (gross_minutes > 0 AND gross_minutes <= 1440),
        break_minutes INT NOT NULL DEFAULT 0 CHECK (break_minutes >= 0 AND break_minutes < gross_minutes),
        available_productive_minutes INT NOT NULL CHECK (available_productive_minutes > 0),
        working_days INT[] NOT NULL DEFAULT ARRAY[1,2,3,4,5,6],
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,

      // 5. Employee Operation Assignments (supports mid-shift transfers, multi-product & full history)
      `CREATE TABLE IF NOT EXISTS employee_operation_assignments (
        id BIGSERIAL PRIMARY KEY,
        assignment_code VARCHAR(60) UNIQUE NOT NULL,
        employee_id INT NOT NULL REFERENCES performance_employees(id) ON DELETE RESTRICT,
        emp_id VARCHAR(50) NOT NULL,
        department_id INT REFERENCES departments(id) ON DELETE SET NULL,
        product_id INT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        operation_id INT NOT NULL REFERENCES manufacturing_operations(id) ON DELETE RESTRICT,
        hardware_id VARCHAR(100) NOT NULL,
        production_order_id INT REFERENCES work_orders(id) ON DELETE SET NULL,
        workstation VARCHAR(120) DEFAULT '',
        shift_id INT REFERENCES manufacturing_shifts(id) ON DELETE SET NULL,
        shift_name VARCHAR(120) DEFAULT '',
        supervisor_name VARCHAR(150) DEFAULT '',
        start_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        end_at TIMESTAMPTZ DEFAULT NULL,
        daily_target NUMERIC(12, 2) CHECK (daily_target IS NULL OR daily_target >= 0),
        status VARCHAR(30) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'transferred', 'completed', 'inactive')),
        notes TEXT DEFAULT '',
        assigned_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_emp_op_assign_emp_time
        ON employee_operation_assignments (employee_id, status, start_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_emp_op_assign_hw
        ON employee_operation_assignments (UPPER(TRIM(hardware_id)), status, start_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_emp_op_assign_order
        ON employee_operation_assignments (production_order_id, operation_id, status)`,

      // 6. Hardware Button Production Events & Supervisor Exception Queue
      `CREATE TABLE IF NOT EXISTS hardware_production_events (
        id BIGSERIAL PRIMARY KEY,
        event_uid VARCHAR(120) UNIQUE NOT NULL,
        idempotency_key VARCHAR(150) UNIQUE,
        hardware_id VARCHAR(100) NOT NULL,
        employee_id INT REFERENCES performance_employees(id) ON DELETE SET NULL,
        emp_id VARCHAR(50),
        department_id INT REFERENCES departments(id) ON DELETE SET NULL,
        product_id INT REFERENCES products(id) ON DELETE SET NULL,
        operation_id INT REFERENCES manufacturing_operations(id) ON DELETE SET NULL,
        production_order_id INT REFERENCES work_orders(id) ON DELETE SET NULL,
        assignment_id BIGINT REFERENCES employee_operation_assignments(id) ON DELETE SET NULL,
        workstation VARCHAR(120),
        shift_id INT REFERENCES manufacturing_shifts(id) ON DELETE SET NULL,
        quantity NUMERIC(12, 4) NOT NULL DEFAULT 1 CHECK (quantity > 0),
        standard_time_snapshot_minutes NUMERIC(10, 4),
        event_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        processing_status VARCHAR(40) NOT NULL DEFAULT 'accepted' CHECK (
          processing_status IN (
            'accepted',
            'duplicate_idempotent',
            'duplicate_debounce',
            'exception_unassigned',
            'exception_ambiguous',
            'invalid_hardware',
            'rejected_inactive',
            'resolved_accepted',
            'resolved_discarded'
          )
        ),
        duplicate_status VARCHAR(30) NOT NULL DEFAULT 'unique' CHECK (
          duplicate_status IN ('unique', 'idempotent_duplicate', 'debounce_duplicate')
        ),
        source VARCHAR(30) NOT NULL DEFAULT 'HARDWARE',
        exception_reason TEXT,
        resolved_by VARCHAR(255),
        resolved_at TIMESTAMPTZ,
        resolution_notes TEXT,
        raw_payload JSONB DEFAULT '{}'::jsonb
      )`,
      `CREATE INDEX IF NOT EXISTS idx_hw_prod_events_emp_time
        ON hardware_production_events (employee_id, event_timestamp DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_hw_prod_events_hw_time
        ON hardware_production_events (UPPER(TRIM(hardware_id)), event_timestamp DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_hw_prod_events_status
        ON hardware_production_events (processing_status, event_timestamp DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_hw_prod_events_order_op
        ON hardware_production_events (production_order_id, operation_id, processing_status)`,

      // 7. Optional Start/Pause/Resume/Complete Task Timing Workflow (non-mandatory for 1-button mode)
      `CREATE TABLE IF NOT EXISTS task_time_sessions (
        id BIGSERIAL PRIMARY KEY,
        session_code VARCHAR(60) UNIQUE NOT NULL,
        employee_id INT NOT NULL REFERENCES performance_employees(id) ON DELETE RESTRICT,
        assignment_id BIGINT REFERENCES employee_operation_assignments(id) ON DELETE SET NULL,
        product_id INT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        operation_id INT NOT NULL REFERENCES manufacturing_operations(id) ON DELETE RESTRICT,
        production_order_id INT REFERENCES work_orders(id) ON DELETE SET NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'paused', 'completed', 'cancelled')),
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        paused_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        accumulated_active_seconds INT NOT NULL DEFAULT 0 CHECK (accumulated_active_seconds >= 0),
        completed_qty NUMERIC(12, 4) NOT NULL DEFAULT 0,
        notes TEXT DEFAULT '',
        created_by VARCHAR(255),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,

      // 8. Authorised Downtime & Approved Breaks
      `CREATE TABLE IF NOT EXISTS production_downtime_logs (
        id BIGSERIAL PRIMARY KEY,
        downtime_code VARCHAR(60) UNIQUE NOT NULL,
        employee_id INT REFERENCES performance_employees(id) ON DELETE CASCADE,
        department_id INT REFERENCES departments(id) ON DELETE SET NULL,
        production_order_id INT REFERENCES work_orders(id) ON DELETE SET NULL,
        operation_id INT REFERENCES manufacturing_operations(id) ON DELETE SET NULL,
        downtime_type VARCHAR(40) NOT NULL CHECK (downtime_type IN ('approved_break', 'machine_breakdown', 'material_shortage', 'power_outage', 'changeover', 'training', 'other_authorised')),
        start_at TIMESTAMPTZ NOT NULL,
        end_at TIMESTAMPTZ NOT NULL,
        duration_minutes NUMERIC(10, 2) NOT NULL CHECK (duration_minutes > 0),
        is_approved BOOLEAN NOT NULL DEFAULT TRUE,
        approved_by VARCHAR(255),
        reason TEXT NOT NULL DEFAULT '',
        created_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_downtime_emp_date
        ON production_downtime_logs (employee_id, start_at DESC, is_approved)`,

      // 9. Quality Inspections & Rework Tracking (strictly prevents double-counting)
      `CREATE TABLE IF NOT EXISTS operation_quality_inspections (
        id BIGSERIAL PRIMARY KEY,
        inspection_code VARCHAR(60) UNIQUE NOT NULL,
        employee_id INT NOT NULL REFERENCES performance_employees(id) ON DELETE RESTRICT,
        product_id INT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        operation_id INT NOT NULL REFERENCES manufacturing_operations(id) ON DELETE RESTRICT,
        responsible_operation_id INT REFERENCES manufacturing_operations(id) ON DELETE SET NULL,
        production_order_id INT REFERENCES work_orders(id) ON DELETE SET NULL,
        inspection_scope VARCHAR(20) NOT NULL DEFAULT 'component' CHECK (inspection_scope IN ('component', 'final_product')),
        submitted_qty NUMERIC(12, 4) NOT NULL CHECK (submitted_qty >= 0),
        inspected_qty NUMERIC(12, 4) NOT NULL CHECK (inspected_qty >= 0),
        first_pass_accepted_qty NUMERIC(12, 4) NOT NULL DEFAULT 0 CHECK (first_pass_accepted_qty >= 0),
        rejected_qty NUMERIC(12, 4) NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0),
        rework_qty NUMERIC(12, 4) NOT NULL DEFAULT 0 CHECK (rework_qty >= 0),
        accepted_after_rework_qty NUMERIC(12, 4) NOT NULL DEFAULT 0 CHECK (accepted_after_rework_qty >= 0),
        pending_inspection_qty NUMERIC(12, 4) NOT NULL DEFAULT 0 CHECK (pending_inspection_qty >= 0),
        defect_reason VARCHAR(255) DEFAULT '',
        rework_status VARCHAR(30) NOT NULL DEFAULT 'none' CHECK (rework_status IN ('none', 'pending_rework', 'in_rework', 'rework_completed', 'scrapped')),
        inspector_id INT,
        inspector_name VARCHAR(200) NOT NULL,
        inspected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        remarks TEXT DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (accepted_after_rework_qty <= rework_qty),
        CHECK (first_pass_accepted_qty + rejected_qty + rework_qty <= inspected_qty + 0.0001)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_op_qc_emp_date
        ON operation_quality_inspections (employee_id, inspected_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_op_qc_order_op
        ON operation_quality_inspections (production_order_id, operation_id, inspection_scope)`,

      // 10. WIP Quantity Transactions Ledger (atomic movements & assembly consumption)
      `CREATE TABLE IF NOT EXISTS wip_quantity_transactions (
        id BIGSERIAL PRIMARY KEY,
        tx_code VARCHAR(64) UNIQUE NOT NULL,
        production_order_id INT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
        product_id INT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        operation_id INT REFERENCES manufacturing_operations(id) ON DELETE SET NULL,
        employee_id INT REFERENCES performance_employees(id) ON DELETE SET NULL,
        tx_type VARCHAR(40) NOT NULL CHECK (
          tx_type IN (
            'component_completed',
            'component_qc_accepted',
            'component_qc_rejected',
            'component_rework_started',
            'component_rework_accepted',
            'transferred_next',
            'consumed_in_assembly',
            'assembly_completed',
            'finished_qc_approved',
            'finished_qc_rejected',
            'manual_correction'
          )
        ),
        quantity NUMERIC(14, 4) NOT NULL,
        source_event_id BIGINT REFERENCES hardware_production_events(id) ON DELETE SET NULL,
        reference_id VARCHAR(120),
        performed_by VARCHAR(255),
        notes TEXT DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_wip_tx_order_op_type
        ON wip_quantity_transactions (production_order_id, operation_id, tx_type)`,

      // 11. Production Assembly & Finished Toy Records
      `CREATE TABLE IF NOT EXISTS production_assembly_records (
        id BIGSERIAL PRIMARY KEY,
        assembly_code VARCHAR(60) UNIQUE NOT NULL,
        production_order_id INT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
        product_id INT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        assembled_qty NUMERIC(12, 4) NOT NULL CHECK (assembled_qty > 0),
        final_approved_qty NUMERIC(12, 4) NOT NULL DEFAULT 0 CHECK (final_approved_qty >= 0),
        final_rejected_qty NUMERIC(12, 4) NOT NULL DEFAULT 0 CHECK (final_rejected_qty >= 0),
        rework_required_qty NUMERIC(12, 4) NOT NULL DEFAULT 0 CHECK (rework_required_qty >= 0),
        status VARCHAR(40) NOT NULL DEFAULT 'awaiting_final_qc' CHECK (
          status IN ('assembly_in_progress', 'awaiting_final_qc', 'finished_approved', 'rework_required')
        ),
        assembled_by VARCHAR(255),
        inspected_by VARCHAR(255),
        assembled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        inspected_at TIMESTAMPTZ,
        notes TEXT DEFAULT ''
      )`,
      `CREATE INDEX IF NOT EXISTS idx_prod_assembly_order
        ON production_assembly_records (production_order_id, status)`,

      // 12. Performance Scoring & Governance Policy (management-configurable weights & thresholds)
      `CREATE TABLE IF NOT EXISTS performance_scoring_policies (
        id SERIAL PRIMARY KEY,
        policy_name VARCHAR(120) UNIQUE NOT NULL,
        productivity_weight NUMERIC(5, 2) NOT NULL CHECK (productivity_weight >= 0 AND productivity_weight <= 100),
        quality_weight NUMERIC(5, 2) NOT NULL CHECK (quality_weight >= 0 AND quality_weight <= 100),
        consistency_weight NUMERIC(5, 2) NOT NULL CHECK (consistency_weight >= 0 AND consistency_weight <= 100),
        productivity_metric_mode VARCHAR(30) NOT NULL DEFAULT 'accepted_output' CHECK (productivity_metric_mode IN ('accepted_output', 'gross_output')),
        quality_metric_mode VARCHAR(30) NOT NULL DEFAULT 'final_acceptance' CHECK (quality_metric_mode IN ('first_pass', 'final_acceptance')),
        max_productivity_score_cap NUMERIC(6, 2) NOT NULL DEFAULT 120.00 CHECK (max_productivity_score_cap >= 100 AND max_productivity_score_cap <= 200),
        consistency_min_productivity_pct NUMERIC(5, 2) NOT NULL DEFAULT 85.00,
        consistency_min_quality_pct NUMERIC(5, 2) NOT NULL DEFAULT 95.00,
        min_eligible_workdays_weekly INT NOT NULL DEFAULT 4 CHECK (min_eligible_workdays_weekly >= 1),
        min_eligible_workdays_monthly INT NOT NULL DEFAULT 15 CHECK (min_eligible_workdays_monthly >= 1),
        min_reward_productivity_pct NUMERIC(5, 2) NOT NULL DEFAULT 90.00,
        min_reward_quality_pct NUMERIC(5, 2) NOT NULL DEFAULT 95.00,
        hardware_debounce_seconds INT NOT NULL DEFAULT 2 CHECK (hardware_debounce_seconds >= 0 AND hardware_debounce_seconds <= 120),
        scoring_bands JSONB NOT NULL DEFAULT '[]'::jsonb,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        updated_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (ROUND(productivity_weight + quality_weight + consistency_weight, 2) = 100.00)
      )`,

      // 13. Reward Rules & Approval History
      `CREATE TABLE IF NOT EXISTS employee_reward_rules (
        id SERIAL PRIMARY KEY,
        rule_code VARCHAR(60) UNIQUE NOT NULL,
        rule_name VARCHAR(160) NOT NULL,
        category VARCHAR(50) NOT NULL CHECK (
          category IN (
            'best_employee_day',
            'best_employee_week',
            'best_employee_month',
            'best_performer_operation',
            'best_quality_performer',
            'most_consistent_employee',
            'overall_best_employee'
          )
        ),
        frequency VARCHAR(20) NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'custom')),
        min_productivity_pct NUMERIC(5, 2) NOT NULL DEFAULT 90.00,
        min_quality_pct NUMERIC(5, 2) NOT NULL DEFAULT 95.00,
        min_working_days INT NOT NULL DEFAULT 1 CHECK (min_working_days >= 1),
        reward_type VARCHAR(80) NOT NULL DEFAULT 'Monetary Bonus',
        reward_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (reward_amount >= 0),
        approval_authority VARCHAR(120) NOT NULL DEFAULT 'Plant Manager / Admin',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS employee_reward_records (
        id BIGSERIAL PRIMARY KEY,
        award_code VARCHAR(60) UNIQUE NOT NULL,
        rule_id INT REFERENCES employee_reward_rules(id) ON DELETE SET NULL,
        category VARCHAR(50) NOT NULL,
        period_type VARCHAR(20) NOT NULL CHECK (period_type IN ('daily', 'weekly', 'monthly', 'custom')),
        period_start DATE NOT NULL,
        period_end DATE NOT NULL,
        employee_id INT NOT NULL REFERENCES performance_employees(id) ON DELETE RESTRICT,
        emp_id VARCHAR(50) NOT NULL,
        operation_id INT REFERENCES manufacturing_operations(id) ON DELETE SET NULL,
        productivity_pct NUMERIC(8, 2) NOT NULL,
        quality_pct NUMERIC(8, 2) NOT NULL,
        consistency_pct NUMERIC(8, 2) NOT NULL,
        final_score NUMERIC(8, 2) NOT NULL,
        eligible_working_days INT NOT NULL DEFAULT 0,
        reward_type VARCHAR(80) NOT NULL,
        reward_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
        approval_status VARCHAR(30) NOT NULL DEFAULT 'pending_approval' CHECK (
          approval_status IN ('pending_approval', 'approved', 'rejected', 'disbursed')
        ),
        nominated_by VARCHAR(255),
        approved_by VARCHAR(255),
        approved_at TIMESTAMPTZ,
        review_notes TEXT DEFAULT '',
        supporting_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_emp_rewards_period
        ON employee_reward_records (period_type, period_start DESC, approval_status)`,

      // 14. Dedicated Manufacturing Operations Audit Log
      `CREATE TABLE IF NOT EXISTS manufacturing_audit_logs (
        id BIGSERIAL PRIMARY KEY,
        actor_id INT,
        actor_email VARCHAR(255) NOT NULL,
        actor_role VARCHAR(80),
        entity_type VARCHAR(80) NOT NULL,
        entity_id VARCHAR(120) NOT NULL,
        action VARCHAR(80) NOT NULL,
        before_values JSONB,
        after_values JSONB,
        reason TEXT DEFAULT '',
        ip_address VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_mfg_audit_entity
        ON manufacturing_audit_logs (entity_type, created_at DESC)`,
    ],
  },
  {
    version: '005_dashboard_notifications_and_roster_fixes',
    name: 'Performance Roster Schema Alignment & Persistent Dashboard Notification Centre',
    description:
      'Aligns departments (is_active/status) and roles (is_active) columns across legacy and migrated installations to eliminate roster registration schema drift, and creates dashboard_notifications and dashboard_notification_reads tables for real event-driven notifications. Zero seed or dummy data.',
    statements: [
      // 1. Align departments and roles active flags across legacy & migrated schemas
      `ALTER TABLE departments ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active'`,
      `ALTER TABLE departments ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE`,
      `UPDATE departments SET is_active = (LOWER(COALESCE(status, 'active')) = 'active') WHERE is_active IS NULL`,
      `ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE`,
      `ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT FALSE`,

      // 2. Persistent Role & Permission-Scoped Dashboard Notification Centre (Zero seed data)
      `CREATE TABLE IF NOT EXISTS dashboard_notifications (
        id BIGSERIAL PRIMARY KEY,
        notification_uid VARCHAR(150) UNIQUE NOT NULL,
        notification_type VARCHAR(60) NOT NULL,
        severity VARCHAR(20) NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
        title VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        target_permission VARCHAR(120) NOT NULL,
        department_id INT REFERENCES departments(id) ON DELETE SET NULL,
        department_name VARCHAR(150),
        employee_id INT REFERENCES performance_employees(id) ON DELETE SET NULL,
        operation_id INT,
        production_order_id INT,
        action_route VARCHAR(255),
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_dash_notif_perm_created
        ON dashboard_notifications (target_permission, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_dash_notif_dept_created
        ON dashboard_notifications (department_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_dash_notif_emp_created
        ON dashboard_notifications (employee_id, created_at DESC)`,
      `CREATE TABLE IF NOT EXISTS dashboard_notification_reads (
        notification_id BIGINT NOT NULL REFERENCES dashboard_notifications(id) ON DELETE CASCADE,
        user_id INT NOT NULL,
        read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (notification_id, user_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_dash_notif_reads_user
        ON dashboard_notification_reads (user_id, read_at DESC)`,
    ],
  },
  {
    version: '006_operation_performance_enhancements',
    name: 'Operation Standard Time Units, Optional Product Assignment, Rework Time, Policy Version History & Performance Snapshots',
    description:
      'Extends Operation Master for Minutes/Seconds time units and standard approvers, makes product_id optional where applicable on employee operation assignments, quality inspections, and task sessions, tracks rework_minutes, adds scoring policy version history, historical employee performance snapshots, and Annual Employee Recognition reward category. Strictly zero seed or dummy data.',
    statements: [
      // 1. Support both Minutes and Seconds time_unit + original entered standard_time_value on manufacturing_operations
      `ALTER TABLE manufacturing_operations ADD COLUMN IF NOT EXISTS standard_time_value NUMERIC(12, 4)`,
      `UPDATE manufacturing_operations SET standard_time_value = standard_time_minutes WHERE standard_time_value IS NULL`,
      `DO $$
      DECLARE
        con_name TEXT;
      BEGIN
        FOR con_name IN
          SELECT c.conname
          FROM pg_constraint c
          WHERE c.conrelid = 'manufacturing_operations'::regclass
            AND c.contype = 'c'
            AND pg_get_constraintdef(c.oid) ILIKE '%time_unit%'
        LOOP
          EXECUTE format('ALTER TABLE manufacturing_operations DROP CONSTRAINT %I', con_name);
        END LOOP;
        ALTER TABLE manufacturing_operations
          ADD CONSTRAINT chk_manufacturing_operations_time_unit
          CHECK (time_unit IN ('Minutes', 'Seconds'));
      END $$;`,

      // 2. Extend operation_standard_history with time_unit, standard_time_value, and approved_by
      `ALTER TABLE operation_standard_history ADD COLUMN IF NOT EXISTS time_unit VARCHAR(20) NOT NULL DEFAULT 'Minutes'`,
      `ALTER TABLE operation_standard_history ADD COLUMN IF NOT EXISTS standard_time_value NUMERIC(12, 4)`,
      `ALTER TABLE operation_standard_history ADD COLUMN IF NOT EXISTS approved_by VARCHAR(255)`,
      `UPDATE operation_standard_history SET standard_time_value = standard_time_minutes WHERE standard_time_value IS NULL`,
      `UPDATE operation_standard_history SET approved_by = changed_by WHERE approved_by IS NULL`,

      // 3. Make product_id optional on employee_operation_assignments, quality inspections, and task sessions; track standard_time_version_id & rework_minutes
      `ALTER TABLE employee_operation_assignments ALTER COLUMN product_id DROP NOT NULL`,
      `ALTER TABLE employee_operation_assignments ADD COLUMN IF NOT EXISTS standard_time_version_id BIGINT REFERENCES operation_standard_history(id) ON DELETE SET NULL`,
      `ALTER TABLE operation_quality_inspections ALTER COLUMN product_id DROP NOT NULL`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS rework_minutes NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (rework_minutes >= 0)`,
      `ALTER TABLE task_time_sessions ALTER COLUMN product_id DROP NOT NULL`,

      // 4. Extend performance_scoring_policies with max_final_score_scale & version_number + default productivity_metric_mode = 'gross_output'
      `ALTER TABLE performance_scoring_policies ALTER COLUMN productivity_metric_mode SET DEFAULT 'gross_output'`,
      `ALTER TABLE performance_scoring_policies ADD COLUMN IF NOT EXISTS max_final_score_scale NUMERIC(6, 2) NOT NULL DEFAULT 100.00 CHECK (max_final_score_scale >= 100 AND max_final_score_scale <= 200)`,
      `ALTER TABLE performance_scoring_policies ADD COLUMN IF NOT EXISTS version_number INT NOT NULL DEFAULT 1`,

      // 5. Scoring Policy Version History (preserves rule version for historical audits)
      `CREATE TABLE IF NOT EXISTS performance_scoring_policy_history (
        id BIGSERIAL PRIMARY KEY,
        policy_id INT REFERENCES performance_scoring_policies(id) ON DELETE SET NULL,
        policy_name VARCHAR(120) NOT NULL,
        version_number INT NOT NULL DEFAULT 1,
        productivity_weight NUMERIC(5, 2) NOT NULL,
        quality_weight NUMERIC(5, 2) NOT NULL,
        consistency_weight NUMERIC(5, 2) NOT NULL,
        productivity_metric_mode VARCHAR(30) NOT NULL,
        quality_metric_mode VARCHAR(30) NOT NULL,
        max_productivity_score_cap NUMERIC(6, 2) NOT NULL,
        max_final_score_scale NUMERIC(6, 2) NOT NULL DEFAULT 100.00,
        consistency_min_productivity_pct NUMERIC(5, 2) NOT NULL,
        consistency_min_quality_pct NUMERIC(5, 2) NOT NULL,
        min_eligible_workdays_weekly INT NOT NULL,
        min_eligible_workdays_monthly INT NOT NULL,
        min_reward_productivity_pct NUMERIC(5, 2) NOT NULL,
        min_reward_quality_pct NUMERIC(5, 2) NOT NULL,
        hardware_debounce_seconds INT NOT NULL DEFAULT 2,
        scoring_bands JSONB NOT NULL DEFAULT '[]'::jsonb,
        approved_by VARCHAR(255) NOT NULL,
        effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        effective_to TIMESTAMPTZ DEFAULT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_scoring_policy_history_eff
        ON performance_scoring_policy_history (effective_from DESC, id DESC)`,

      // 6. Historical Employee Performance Snapshots (reproducible historical evaluations linked to rule version)
      `CREATE TABLE IF NOT EXISTS employee_performance_snapshots (
        id BIGSERIAL PRIMARY KEY,
        snapshot_code VARCHAR(64) UNIQUE NOT NULL,
        period_type VARCHAR(20) NOT NULL CHECK (period_type IN ('daily', 'weekly', 'monthly', 'custom')),
        period_start DATE NOT NULL,
        period_end DATE NOT NULL,
        employee_id INT NOT NULL REFERENCES performance_employees(id) ON DELETE RESTRICT,
        emp_id VARCHAR(50) NOT NULL,
        department_id INT REFERENCES departments(id) ON DELETE SET NULL,
        policy_version_id BIGINT REFERENCES performance_scoring_policy_history(id) ON DELETE SET NULL,
        policy_version_number INT NOT NULL DEFAULT 1,
        time_basis VARCHAR(40) NOT NULL DEFAULT 'scheduled_assignment_shift',
        is_provisional BOOLEAN NOT NULL DEFAULT FALSE,
        provisional_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
        available_productive_minutes NUMERIC(12, 2) NOT NULL DEFAULT 0,
        submitted_qty NUMERIC(14, 4) NOT NULL DEFAULT 0,
        final_accepted_qty NUMERIC(14, 4) NOT NULL DEFAULT 0,
        gross_productivity_pct NUMERIC(8, 2) NOT NULL DEFAULT 0,
        accepted_productivity_pct NUMERIC(8, 2) NOT NULL DEFAULT 0,
        first_pass_quality_pct NUMERIC(8, 2),
        final_acceptance_pct NUMERIC(8, 2),
        consistency_pct NUMERIC(8, 2) NOT NULL DEFAULT 0,
        final_score NUMERIC(8, 2) NOT NULL DEFAULT 0,
        scoring_band VARCHAR(60) NOT NULL DEFAULT 'Evaluated',
        reward_eligible BOOLEAN NOT NULL DEFAULT FALSE,
        breakdown_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        generated_by VARCHAR(255) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_emp_perf_snapshots_period_emp
        ON employee_performance_snapshots (period_type, period_start DESC, employee_id)`,

      // 7. Extend reward categories & frequencies to support Annual Employee Recognition
      `DO $$
      DECLARE
        con_name TEXT;
      BEGIN
        FOR con_name IN
          SELECT c.conname
          FROM pg_constraint c
          WHERE c.conrelid = 'employee_reward_rules'::regclass
            AND c.contype = 'c'
            AND (pg_get_constraintdef(c.oid) ILIKE '%category%' OR pg_get_constraintdef(c.oid) ILIKE '%frequency%')
        LOOP
          EXECUTE format('ALTER TABLE employee_reward_rules DROP CONSTRAINT %I', con_name);
        END LOOP;
        ALTER TABLE employee_reward_rules
          ADD CONSTRAINT chk_employee_reward_rules_category
          CHECK (category IN (
            'best_employee_day',
            'best_employee_week',
            'best_employee_month',
            'best_performer_operation',
            'best_quality_performer',
            'most_consistent_employee',
            'annual_recognition',
            'overall_best_employee'
          ));
        ALTER TABLE employee_reward_rules
          ADD CONSTRAINT chk_employee_reward_rules_frequency
          CHECK (frequency IN ('daily', 'weekly', 'monthly', 'annual', 'custom'));
      END $$;`,
      `DO $$
      DECLARE
        con_name TEXT;
      BEGIN
        FOR con_name IN
          SELECT c.conname
          FROM pg_constraint c
          WHERE c.conrelid = 'employee_reward_records'::regclass
            AND c.contype = 'c'
            AND pg_get_constraintdef(c.oid) ILIKE '%period_type%'
        LOOP
          EXECUTE format('ALTER TABLE employee_reward_records DROP CONSTRAINT %I', con_name);
        END LOOP;
        ALTER TABLE employee_reward_records
          ADD CONSTRAINT chk_employee_reward_records_period_type
          CHECK (period_type IN ('daily', 'weekly', 'monthly', 'annual', 'custom'));
      END $$;`,
    ],
  },
  {
    version: '007_phase1_completion',
    name: 'Phase 1 Completion: Employee History, Configurable BOM Dependencies, Defect Master & Attachments, WIP Adjustments, Forecast Calendar/Accuracy, Reward Disbursement, Scheduled Reports & Filter Presets',
    description:
      'Strictly additive, rollback-safe PostgreSQL schema extensions for Phase 1 completion: employee_edit_history, BOM predecessor/parallel fields & product_bom_revision_history, quality_defect_reasons, QC hold/release & quality_inspection_attachments, WIP transfer target/reason columns, manufacturing_calendar_settings, manufacturing_holidays, production_forecast_history, reward disbursement metadata, scheduled_report_configs, scheduled_report_runs, and dashboard_filter_presets. Strictly zero seed or dummy data.',
    statements: [
      // 1. User Management: Employee Edit History
      `CREATE TABLE IF NOT EXISTS employee_edit_history (
        id BIGSERIAL PRIMARY KEY,
        employee_id INT NOT NULL REFERENCES performance_employees(id) ON DELETE CASCADE,
        emp_id VARCHAR(50) NOT NULL,
        action VARCHAR(50) NOT NULL,
        changed_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
        before_values JSONB,
        after_values JSONB,
        changed_by VARCHAR(255) NOT NULL,
        ip_address VARCHAR(80),
        reason TEXT DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_emp_edit_history_emp
        ON employee_edit_history (employee_id, created_at DESC)`,

      // 2. Operations & Product BOM: Predecessor, Parallel Group, Version & BOM Revision History
      `ALTER TABLE product_operation_structures ADD COLUMN IF NOT EXISTS predecessor_operation_id INT REFERENCES manufacturing_operations(id) ON DELETE SET NULL`,
      `ALTER TABLE product_operation_structures ADD COLUMN IF NOT EXISTS parallel_group VARCHAR(60)`,
      `ALTER TABLE product_operation_structures ADD COLUMN IF NOT EXISTS bom_version INT NOT NULL DEFAULT 1`,
      `CREATE TABLE IF NOT EXISTS product_bom_revision_history (
        id BIGSERIAL PRIMARY KEY,
        product_id INT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        structure_id INT,
        revision_number INT NOT NULL DEFAULT 1,
        action VARCHAR(30) NOT NULL CHECK (action IN ('created', 'updated', 'removed')),
        change_reason TEXT DEFAULT '',
        before_snapshot JSONB,
        after_snapshot JSONB,
        changed_by VARCHAR(255) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_prod_bom_rev_product
        ON product_bom_revision_history (product_id, created_at DESC)`,

      // 3. Quality Inspection: Defect Reason Master, Batch QC Hold/Release & Evidence Attachments
      `CREATE TABLE IF NOT EXISTS quality_defect_reasons (
        id SERIAL PRIMARY KEY,
        reason_code VARCHAR(50) UNIQUE NOT NULL,
        reason_name VARCHAR(180) NOT NULL,
        category VARCHAR(80) NOT NULL DEFAULT 'Workmanship',
        severity VARCHAR(20) NOT NULL DEFAULT 'major' CHECK (severity IN ('minor', 'major', 'critical')),
        default_operation_id INT REFERENCES manufacturing_operations(id) ON DELETE SET NULL,
        description TEXT DEFAULT '',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_qc_defect_reasons_active
        ON quality_defect_reasons (is_active, category)`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS defect_reason_id INT REFERENCES quality_defect_reasons(id) ON DELETE SET NULL`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS defect_category VARCHAR(80) DEFAULT ''`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS qc_hold_status VARCHAR(30) NOT NULL DEFAULT 'released' CHECK (qc_hold_status IN ('released', 'on_hold'))`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS hold_reason TEXT DEFAULT ''`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS released_by VARCHAR(255)`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ`,
      `CREATE TABLE IF NOT EXISTS quality_inspection_attachments (
        id BIGSERIAL PRIMARY KEY,
        file_uid VARCHAR(120) UNIQUE NOT NULL,
        inspection_id BIGINT NOT NULL REFERENCES operation_quality_inspections(id) ON DELETE CASCADE,
        original_filename VARCHAR(255) NOT NULL,
        stored_filename VARCHAR(255) NOT NULL,
        mime_type VARCHAR(80) NOT NULL,
        file_size_bytes INT NOT NULL CHECK (file_size_bytes > 0),
        caption TEXT DEFAULT '',
        uploaded_by VARCHAR(255) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_qc_attachments_inspection
        ON quality_inspection_attachments (inspection_id, created_at DESC)`,

      // 4. Production Readiness & WIP: Target Operation & Reason for Transfers/Adjustments
      `ALTER TABLE wip_quantity_transactions ADD COLUMN IF NOT EXISTS target_operation_id INT REFERENCES manufacturing_operations(id) ON DELETE SET NULL`,
      `ALTER TABLE wip_quantity_transactions ADD COLUMN IF NOT EXISTS reason TEXT DEFAULT ''`,

      // 5. Forecasting & Bottlenecks: Configurable Calendar, Holidays & Forecast Accuracy History
      `CREATE TABLE IF NOT EXISTS manufacturing_calendar_settings (
        id SERIAL PRIMARY KEY,
        setting_name VARCHAR(120) NOT NULL DEFAULT 'Standard Plant Calendar',
        working_days_per_week INT NOT NULL DEFAULT 6 CHECK (working_days_per_week >= 1 AND working_days_per_week <= 7),
        working_days_per_month INT NOT NULL DEFAULT 26 CHECK (working_days_per_month >= 1 AND working_days_per_month <= 31),
        default_shift_minutes INT NOT NULL DEFAULT 480 CHECK (default_shift_minutes > 0 AND default_shift_minutes <= 1440),
        planned_break_minutes INT NOT NULL DEFAULT 30 CHECK (planned_break_minutes >= 0 AND planned_break_minutes < default_shift_minutes),
        approved_downtime_minutes INT NOT NULL DEFAULT 0 CHECK (approved_downtime_minutes >= 0),
        working_weekdays JSONB NOT NULL DEFAULT '["Mon","Tue","Wed","Thu","Fri","Sat"]'::jsonb,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        updated_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS manufacturing_holidays (
        id SERIAL PRIMARY KEY,
        holiday_date DATE UNIQUE NOT NULL,
        name VARCHAR(180) NOT NULL,
        is_planned_shutdown BOOLEAN NOT NULL DEFAULT FALSE,
        notes TEXT DEFAULT '',
        created_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_mfg_holidays_date
        ON manufacturing_holidays (holiday_date ASC)`,
      `CREATE TABLE IF NOT EXISTS production_forecast_history (
        id BIGSERIAL PRIMARY KEY,
        production_order_id INT REFERENCES work_orders(id) ON DELETE CASCADE,
        product_id INT REFERENCES products(id) ON DELETE SET NULL,
        forecast_date DATE NOT NULL DEFAULT CURRENT_DATE,
        forecasted_daily_output NUMERIC(12, 2) NOT NULL DEFAULT 0,
        forecasted_weekly_output NUMERIC(12, 2) NOT NULL DEFAULT 0,
        forecasted_monthly_output NUMERIC(12, 2) NOT NULL DEFAULT 0,
        actual_daily_output NUMERIC(12, 2) NOT NULL DEFAULT 0,
        accuracy_pct NUMERIC(6, 2),
        bottleneck_operation_name VARCHAR(180),
        estimated_days_remaining NUMERIC(10, 2),
        created_by VARCHAR(255) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_prod_forecast_hist_order
        ON production_forecast_history (production_order_id, forecast_date DESC)`,

      // 6. Best Employee & Rewards: Disbursement Metadata
      `ALTER TABLE employee_reward_records ADD COLUMN IF NOT EXISTS disbursed_by VARCHAR(255)`,
      `ALTER TABLE employee_reward_records ADD COLUMN IF NOT EXISTS disbursed_at TIMESTAMPTZ`,
      `ALTER TABLE employee_reward_records ADD COLUMN IF NOT EXISTS payout_reference VARCHAR(120)`,
      `ALTER TABLE employee_reward_records ADD COLUMN IF NOT EXISTS payout_notes TEXT DEFAULT ''`,

      // 7. Scheduled Reporting, Delivery History & Saved Filter Presets
      `CREATE TABLE IF NOT EXISTS scheduled_report_configs (
        id SERIAL PRIMARY KEY,
        schedule_name VARCHAR(180) NOT NULL,
        report_type VARCHAR(60) NOT NULL CHECK (
          report_type IN ('performance', 'production', 'readiness', 'forecast', 'quality', 'rewards')
        ),
        frequency VARCHAR(20) NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly')),
        format VARCHAR(16) NOT NULL DEFAULT 'xlsx' CHECK (format IN ('xlsx', 'pdf')),
        recipients JSONB NOT NULL DEFAULT '[]'::jsonb,
        filter_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        required_permission VARCHAR(120) NOT NULL DEFAULT 'operations.reports.export',
        department_scope VARCHAR(120),
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        last_run_at TIMESTAMPTZ,
        next_run_at TIMESTAMPTZ,
        created_by VARCHAR(255) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS scheduled_report_runs (
        id BIGSERIAL PRIMARY KEY,
        schedule_id INT REFERENCES scheduled_report_configs(id) ON DELETE SET NULL,
        trigger_type VARCHAR(30) NOT NULL DEFAULT 'manual',
        period_start DATE NOT NULL,
        period_end DATE NOT NULL,
        row_count INT NOT NULL DEFAULT 0,
        delivery_status VARCHAR(30) NOT NULL DEFAULT 'generated' CHECK (
          delivery_status IN ('generated', 'sent', 'emailed', 'failed', 'skipped_no_smtp')
        ),
        recipients_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        error_message TEXT DEFAULT '',
        triggered_by VARCHAR(255) NOT NULL,
        executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_sched_report_runs_sched
        ON scheduled_report_runs (schedule_id, executed_at DESC)`,
      `CREATE TABLE IF NOT EXISTS dashboard_filter_presets (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL,
        preset_name VARCHAR(120) NOT NULL,
        module_key VARCHAR(60) NOT NULL DEFAULT 'dashboard',
        filter_json JSONB NOT NULL DEFAULT '{}'::jsonb,
        is_default BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, module_key, preset_name)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_dash_filter_presets_user
        ON dashboard_filter_presets (user_id, module_key)`,
    ],
  },
  {
    version: '008_workforce_shifts_overtime_downtime_quality',
    name: 'workforce_shifts_overtime_downtime_quality',
    description:
      'Additive schema for Overnight Shifts & Multi-Breaks, Employee Shift Schedules, Assignment History, Hardware Device Mappings & Resolution History, Active/Shared Downtime Tracking, Quality Inspection Lifecycle, and Overtime Policies/Records/Audit.',
    statements: [
      // 1. Shifts & Working Time enhancements (overnight, description, multiple paid/unpaid breaks, effective dates)
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS planned_end_date DATE`,
      `ALTER TABLE manufacturing_shifts ADD COLUMN IF NOT EXISTS description TEXT DEFAULT ''`,
      `ALTER TABLE manufacturing_shifts ADD COLUMN IF NOT EXISTS is_overnight BOOLEAN NOT NULL DEFAULT FALSE`,
      `ALTER TABLE manufacturing_shifts ADD COLUMN IF NOT EXISTS breaks JSONB NOT NULL DEFAULT '[]'::jsonb`,
      `ALTER TABLE manufacturing_shifts ADD COLUMN IF NOT EXISTS effective_from DATE`,
      `ALTER TABLE manufacturing_shifts ADD COLUMN IF NOT EXISTS effective_to DATE`,

      // Employee-to-Shift schedule assignments (history-preserving)
      `CREATE TABLE IF NOT EXISTS employee_shift_assignments (
        id BIGSERIAL PRIMARY KEY,
        employee_id INT NOT NULL REFERENCES performance_employees(id) ON DELETE CASCADE,
        shift_id INT NOT NULL REFERENCES manufacturing_shifts(id) ON DELETE RESTRICT,
        effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
        effective_to DATE,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        notes TEXT DEFAULT '',
        assigned_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (effective_to IS NULL OR effective_to >= effective_from)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_emp_shift_assign_emp
        ON employee_shift_assignments (employee_id, is_active, effective_from DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_emp_shift_assign_shift
        ON employee_shift_assignments (shift_id, is_active)`,

      // 2. Employee Assignment History (immutable audit log of creations, edits, transfers, closures)
      `CREATE TABLE IF NOT EXISTS employee_assignment_history (
        id BIGSERIAL PRIMARY KEY,
        assignment_id BIGINT REFERENCES employee_operation_assignments(id) ON DELETE CASCADE,
        previous_assignment_id BIGINT REFERENCES employee_operation_assignments(id) ON DELETE SET NULL,
        employee_id INT NOT NULL REFERENCES performance_employees(id) ON DELETE CASCADE,
        action VARCHAR(40) NOT NULL,
        effective_start_at TIMESTAMPTZ,
        effective_end_at TIMESTAMPTZ,
        before_snapshot JSONB,
        after_snapshot JSONB,
        reason TEXT DEFAULT '',
        changed_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_emp_assign_hist_assign
        ON employee_assignment_history (assignment_id, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_emp_assign_hist_emp
        ON employee_assignment_history (employee_id, created_at DESC)`,

      // 3. Hardware Device Mappings & Exception Resolution History
      `CREATE TABLE IF NOT EXISTS hardware_device_mappings (
        id SERIAL PRIMARY KEY,
        hardware_id VARCHAR(100) UNIQUE NOT NULL,
        employee_id INT REFERENCES performance_employees(id) ON DELETE SET NULL,
        operation_id INT REFERENCES manufacturing_operations(id) ON DELETE SET NULL,
        workstation VARCHAR(120) DEFAULT '',
        product_id INT REFERENCES products(id) ON DELETE SET NULL,
        production_order_id INT REFERENCES work_orders(id) ON DELETE SET NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        notes TEXT DEFAULT '',
        updated_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_hw_dev_map_hw
        ON hardware_device_mappings (UPPER(TRIM(hardware_id)))`,

      `CREATE TABLE IF NOT EXISTS hardware_exception_resolution_history (
        id BIGSERIAL PRIMARY KEY,
        event_id BIGINT NOT NULL REFERENCES hardware_production_events(id) ON DELETE CASCADE,
        event_uid VARCHAR(120) NOT NULL,
        action VARCHAR(40) NOT NULL,
        previous_status VARCHAR(40),
        new_status VARCHAR(40),
        resolution_notes TEXT DEFAULT '',
        before_snapshot JSONB,
        after_snapshot JSONB,
        resolved_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_hw_exc_hist_event
        ON hardware_exception_resolution_history (event_id, created_at DESC)`,

      // Expand hardware_production_events processing_status constraint safely for full exception taxonomy
      `DO $$
      DECLARE
        con_name TEXT;
      BEGIN
        SELECT conname INTO con_name
        FROM pg_constraint
        WHERE conrelid = 'hardware_production_events'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%processing_status%'
        LIMIT 1;
        IF con_name IS NOT NULL THEN
          EXECUTE format('ALTER TABLE hardware_production_events DROP CONSTRAINT %I', con_name);
        END IF;
        ALTER TABLE hardware_production_events
          ADD CONSTRAINT chk_hw_events_processing_status CHECK (
            processing_status IN (
              'accepted',
              'duplicate_idempotent',
              'duplicate_debounce',
              'exception_unassigned',
              'exception_ambiguous',
              'invalid_hardware',
              'inactive_hardware',
              'rejected_inactive',
              'exception_expired_assignment',
              'exception_invalid_operation',
              'exception_invalid_timestamp',
              'exception_missing_reference',
              'exception_validation_error',
              'resolved_accepted',
              'resolved_discarded'
            )
          );
      EXCEPTION WHEN undefined_table THEN NULL;
      END $$`,
      `ALTER TABLE hardware_production_events ADD COLUMN IF NOT EXISTS overtime_record_id BIGINT`,

      // 4. Downtime Tracking enhancements (start/end lifecycle, planned/unplanned, shared workstation/dept scope, approval)
      `ALTER TABLE production_downtime_logs ALTER COLUMN end_at DROP NOT NULL`,
      `ALTER TABLE production_downtime_logs ALTER COLUMN duration_minutes DROP NOT NULL`,
      `DO $$
      DECLARE
        con_name TEXT;
      BEGIN
        SELECT conname INTO con_name
        FROM pg_constraint
        WHERE conrelid = 'production_downtime_logs'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%downtime_type%'
        LIMIT 1;
        IF con_name IS NOT NULL THEN
          EXECUTE format('ALTER TABLE production_downtime_logs DROP CONSTRAINT %I', con_name);
        END IF;
        ALTER TABLE production_downtime_logs
          ADD CONSTRAINT chk_downtime_type_v2 CHECK (
            downtime_type IN (
              'planned_downtime',
              'unplanned_downtime',
              'approved_break',
              'machine_breakdown',
              'material_shortage',
              'material_unavailable',
              'power_outage',
              'power_failure',
              'maintenance',
              'quality_stoppage',
              'changeover',
              'training',
              'other_authorised',
              'other'
            )
          );
      EXCEPTION WHEN undefined_table THEN NULL;
      END $$`,
      `DO $$
      DECLARE
        con_name TEXT;
      BEGIN
        SELECT conname INTO con_name
        FROM pg_constraint
        WHERE conrelid = 'production_downtime_logs'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%duration_minutes%'
        LIMIT 1;
        IF con_name IS NOT NULL THEN
          EXECUTE format('ALTER TABLE production_downtime_logs DROP CONSTRAINT %I', con_name);
        END IF;
        ALTER TABLE production_downtime_logs
          ADD CONSTRAINT chk_downtime_duration_v2 CHECK (duration_minutes IS NULL OR duration_minutes >= 0);
      EXCEPTION WHEN undefined_table THEN NULL;
      END $$`,
      `ALTER TABLE production_downtime_logs ADD COLUMN IF NOT EXISTS downtime_category VARCHAR(30) NOT NULL DEFAULT 'unplanned' CHECK (downtime_category IN ('planned', 'unplanned'))`,
      `ALTER TABLE production_downtime_logs ADD COLUMN IF NOT EXISTS scope_type VARCHAR(30) NOT NULL DEFAULT 'employee' CHECK (scope_type IN ('employee', 'workstation', 'department'))`,
      `ALTER TABLE production_downtime_logs ADD COLUMN IF NOT EXISTS workstation VARCHAR(120) DEFAULT ''`,
      `ALTER TABLE production_downtime_logs ADD COLUMN IF NOT EXISTS affected_employee_ids INT[] NOT NULL DEFAULT ARRAY[]::INT[]`,
      `ALTER TABLE production_downtime_logs ADD COLUMN IF NOT EXISTS status VARCHAR(30) NOT NULL DEFAULT 'approved' CHECK (status IN ('active', 'pending_approval', 'approved', 'rejected', 'completed'))`,
      `ALTER TABLE production_downtime_logs ADD COLUMN IF NOT EXISTS reported_by VARCHAR(255)`,
      `ALTER TABLE production_downtime_logs ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ`,
      `ALTER TABLE production_downtime_logs ADD COLUMN IF NOT EXISTS updated_by VARCHAR(255)`,
      `ALTER TABLE production_downtime_logs ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `CREATE INDEX IF NOT EXISTS idx_downtime_scope_status
        ON production_downtime_logs (scope_type, status, start_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_downtime_workstation
        ON production_downtime_logs (UPPER(TRIM(workstation)), start_at DESC)`,

      // 5. Quality Inspection Lifecycle enhancements (edit, rework completion, reinspection, final approval, duplicate guard)
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS assignment_id BIGINT REFERENCES employee_operation_assignments(id) ON DELETE SET NULL`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS workflow_status VARCHAR(30) NOT NULL DEFAULT 'completed' CHECK (workflow_status IN ('pending', 'in_review', 'accepted', 'rejected', 'rework', 'reinspected', 'completed', 'on_hold'))`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS rework_completed_qty NUMERIC(12, 4) NOT NULL DEFAULT 0 CHECK (rework_completed_qty >= 0)`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS rework_completed_at TIMESTAMPTZ`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS reinspected_at TIMESTAMPTZ`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS final_approved_by VARCHAR(255)`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS final_approved_at TIMESTAMPTZ`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(150)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_op_qc_idempotency
        ON operation_quality_inspections (idempotency_key) WHERE idempotency_key IS NOT NULL AND idempotency_key <> ''`,

      // 6. Overtime Management (Section 13: Policies, Records, Audit History)
      `CREATE TABLE IF NOT EXISTS overtime_policies (
        id SERIAL PRIMARY KEY,
        policy_name VARCHAR(140) NOT NULL,
        is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        eligible_employee_types JSONB NOT NULL DEFAULT '[]'::jsonb,
        eligible_department_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        eligible_role_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        shift_id INT REFERENCES manufacturing_shifts(id) ON DELETE SET NULL,
        max_hours_per_day NUMERIC(6, 2) NOT NULL DEFAULT 4.00 CHECK (max_hours_per_day > 0 AND max_hours_per_day <= 16),
        max_hours_per_week NUMERIC(6, 2) NOT NULL DEFAULT 16.00 CHECK (max_hours_per_week > 0 AND max_hours_per_week <= 60),
        min_duration_minutes INT NOT NULL DEFAULT 30 CHECK (min_duration_minutes >= 0),
        requires_approval BOOLEAN NOT NULL DEFAULT TRUE,
        allow_emergency_post_approval BOOLEAN NOT NULL DEFAULT TRUE,
        rate_multiplier NUMERIC(6, 2) NOT NULL DEFAULT 1.50 CHECK (rate_multiplier >= 1.00),
        holiday_rate_multiplier NUMERIC(6, 2) NOT NULL DEFAULT 2.00 CHECK (holiday_rate_multiplier >= 1.00),
        effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
        effective_to DATE,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_by VARCHAR(255),
        updated_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,

      `CREATE TABLE IF NOT EXISTS employee_overtime_records (
        id BIGSERIAL PRIMARY KEY,
        overtime_code VARCHAR(60) UNIQUE NOT NULL,
        employee_id INT NOT NULL REFERENCES performance_employees(id) ON DELETE RESTRICT,
        department_id INT REFERENCES departments(id) ON DELETE SET NULL,
        shift_id INT REFERENCES manufacturing_shifts(id) ON DELETE SET NULL,
        operation_id INT REFERENCES manufacturing_operations(id) ON DELETE SET NULL,
        production_order_id INT REFERENCES work_orders(id) ON DELETE SET NULL,
        workstation VARCHAR(120) DEFAULT '',
        overtime_type VARCHAR(30) NOT NULL DEFAULT 'planned' CHECK (overtime_type IN ('planned', 'emergency')),
        overtime_window VARCHAR(30) NOT NULL DEFAULT 'after_shift' CHECK (overtime_window IN ('before_shift', 'after_shift', 'non_working_day', 'overnight')),
        work_date DATE NOT NULL,
        planned_start_at TIMESTAMPTZ NOT NULL,
        planned_end_at TIMESTAMPTZ NOT NULL,
        planned_minutes NUMERIC(10, 2) NOT NULL CHECK (planned_minutes > 0),
        actual_start_at TIMESTAMPTZ,
        actual_end_at TIMESTAMPTZ,
        actual_minutes NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (actual_minutes >= 0),
        approved_downtime_minutes NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (approved_downtime_minutes >= 0),
        rate_multiplier NUMERIC(6, 2) NOT NULL DEFAULT 1.50 CHECK (rate_multiplier >= 1.00),
        reason TEXT NOT NULL DEFAULT '',
        status VARCHAR(30) NOT NULL DEFAULT 'requested' CHECK (
          status IN ('draft', 'requested', 'approved', 'rejected', 'in_progress', 'completed', 'cancelled')
        ),
        requested_by VARCHAR(255),
        approved_by VARCHAR(255),
        approved_at TIMESTAMPTZ,
        rejection_reason TEXT DEFAULT '',
        is_post_work_emergency BOOLEAN NOT NULL DEFAULT FALSE,
        notes TEXT DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (planned_end_at > planned_start_at),
        CHECK (actual_end_at IS NULL OR actual_start_at IS NULL OR actual_end_at > actual_start_at)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_emp_overtime_emp_date
        ON employee_overtime_records (employee_id, work_date DESC, status)`,
      `CREATE INDEX IF NOT EXISTS idx_emp_overtime_window
        ON employee_overtime_records (employee_id, planned_start_at, planned_end_at)`,
      `CREATE INDEX IF NOT EXISTS idx_emp_overtime_status
        ON employee_overtime_records (status, work_date DESC)`,

      `CREATE TABLE IF NOT EXISTS overtime_audit_history (
        id BIGSERIAL PRIMARY KEY,
        overtime_id BIGINT NOT NULL REFERENCES employee_overtime_records(id) ON DELETE CASCADE,
        action VARCHAR(50) NOT NULL,
        from_status VARCHAR(30),
        to_status VARCHAR(30),
        reason TEXT DEFAULT '',
        before_snapshot JSONB,
        after_snapshot JSONB,
        changed_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_overtime_audit_ot
        ON overtime_audit_history (overtime_id, created_at DESC)`,
    ],
  },
  {
    version: '009_workforce_workflow_completeness',
    name: 'Workforce Workflows Completeness: Hardware Device Label, Rework Scrap Persistence & Query Indexes',
    description:
      'Idempotent additive schema alignment: adds device_label to hardware_device_mappings, adds rejected_after_rework_qty to operation_quality_inspections for exact rework-outcome accounting, and adds supporting composite indexes. Strictly zero seed or dummy data.',
    statements: [
      `ALTER TABLE hardware_device_mappings ADD COLUMN IF NOT EXISTS device_label VARCHAR(120) DEFAULT ''`,
      `ALTER TABLE operation_quality_inspections ADD COLUMN IF NOT EXISTS rejected_after_rework_qty NUMERIC(12, 4) NOT NULL DEFAULT 0 CHECK (rejected_after_rework_qty >= 0)`,
      `CREATE INDEX IF NOT EXISTS idx_emp_op_assign_dept
        ON employee_operation_assignments (department_id, status, start_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_hw_prod_events_emp_status
        ON hardware_production_events (employee_id, processing_status, event_timestamp DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_op_qc_workflow_status
        ON operation_quality_inspections (workflow_status, inspected_at DESC)`,
    ],
  },
  {
    version: '010_authentication_and_user_management_hardening',
    name: 'Authentication, Password Reset, Session & Account Lockout Schema Hardening',
    description:
      'Idempotent additive schema hardening: reconciles nexora_app_state (state_data/payload), users lockout/password/profile columns, user_roles, password_reset_tokens, and legacy vs enterprise user_sessions columns (status, access_jti, refresh_token_hash) BEFORE creating indexes, plus users_id_seq synchronization.',
    statements: [
      // 1. Reconcile nexora_app_state (`state_data` vs legacy `payload`)
      `CREATE TABLE IF NOT EXISTS nexora_app_state (
        state_key VARCHAR(120) PRIMARY KEY,
        state_data JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `ALTER TABLE nexora_app_state ADD COLUMN IF NOT EXISTS state_data JSONB DEFAULT '{}'::jsonb`,
      `ALTER TABLE nexora_app_state ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'nexora_app_state' AND column_name = 'payload'
        ) THEN
          EXECUTE 'UPDATE nexora_app_state SET state_data = COALESCE(state_data, payload, ''{}''::jsonb) WHERE state_data IS NULL';
          BEGIN
            EXECUTE 'ALTER TABLE nexora_app_state ALTER COLUMN payload DROP NOT NULL';
          EXCEPTION WHEN OTHERS THEN NULL;
          END;
          BEGIN
            EXECUTE 'ALTER TABLE nexora_app_state ALTER COLUMN payload SET DEFAULT ''{}''::jsonb';
          EXCEPTION WHEN OTHERS THEN NULL;
          END;
        END IF;
        UPDATE nexora_app_state SET state_data = '{}'::jsonb WHERE state_data IS NULL;
        BEGIN
          ALTER TABLE nexora_app_state ALTER COLUMN state_data SET DEFAULT '{}'::jsonb;
          ALTER TABLE nexora_app_state ALTER COLUMN state_data SET NOT NULL;
        EXCEPTION WHEN OTHERS THEN NULL;
        END;
        BEGIN
          ALTER TABLE nexora_app_state ALTER COLUMN state_key TYPE VARCHAR(120);
        EXCEPTION WHEN OTHERS THEN NULL;
        END;
      END $$`,

      // 2. Reconcile users table columns & constraints
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS first_name VARCHAR(100)`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS last_name VARCHAR(100)`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS name VARCHAR(255)`,
      `DO $$
      BEGIN
        ALTER TABLE users ALTER COLUMN name DROP NOT NULL;
      EXCEPTION WHEN OTHERS THEN NULL;
      END $$`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(100)`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(50)`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS department VARCHAR(100)`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS designation VARCHAR(100)`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS employee_id VARCHAR(50)`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_picture TEXT`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS is_verified BOOLEAN NOT NULL DEFAULT TRUE`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_count INT NOT NULL DEFAULT 0`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_attempts INT NOT NULL DEFAULT 0`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS last_failed_login_at TIMESTAMPTZ`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS password_history JSONB NOT NULL DEFAULT '[]'::jsonb`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN DEFAULT FALSE`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret_encrypted TEXT`,
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_recovery_codes JSONB DEFAULT '[]'::jsonb`,
      `UPDATE users SET email = LOWER(TRIM(email)) WHERE email IS NOT NULL AND email <> LOWER(TRIM(email))`,
      `UPDATE users SET username = LOWER(TRIM(username)) WHERE username IS NOT NULL AND username <> LOWER(TRIM(username))`,
      `UPDATE users SET is_active = TRUE WHERE is_active IS NULL`,
      `UPDATE users SET is_verified = TRUE WHERE is_verified IS NULL`,
      `UPDATE users SET is_locked = FALSE WHERE is_locked IS NULL`,
      `UPDATE users SET failed_login_count = COALESCE(failed_login_count, failed_login_attempts, 0), failed_login_attempts = COALESCE(failed_login_attempts, failed_login_count, 0) WHERE failed_login_count IS NULL OR failed_login_attempts IS NULL`,

      // 3. Ensure user_roles & password_reset_tokens
      `CREATE TABLE IF NOT EXISTS user_roles (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role_code VARCHAR(80) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, role_code)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_user_roles_user_id ON user_roles(user_id)`,
      `CREATE INDEX IF NOT EXISTS idx_user_roles_role_code ON user_roles(role_code)`,
      `CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash VARCHAR(64) UNIQUE NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_token_hash ON password_reset_tokens(token_hash)`,
      `CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_used ON password_reset_tokens(user_id, used_at)`,

      // 4. Reconcile user_sessions BEFORE creating status/refresh indexes (fixes Alembic 002 & legacy 001 drift)
      `CREATE TABLE IF NOT EXISTS user_sessions (
        id BIGSERIAL PRIMARY KEY,
        session_id VARCHAR(128) UNIQUE,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        username VARCHAR(255),
        user_email VARCHAR(255),
        user_role VARCHAR(100),
        access_jti VARCHAR(128) UNIQUE,
        refresh_token_hash VARCHAR(128),
        previous_refresh_hash VARCHAR(128),
        device_id VARCHAR(128),
        device_name VARCHAR(255),
        device_type VARCHAR(64),
        os_name VARCHAR(100),
        browser_name VARCHAR(100),
        ip_address VARCHAR(64) NOT NULL DEFAULT 'unknown',
        user_agent TEXT,
        client_source VARCHAR(32) NOT NULL DEFAULT 'browser_reported',
        status VARCHAR(32) NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ,
        refresh_expires_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ,
        revoked_by INT,
        revoke_reason VARCHAR(255)
      )`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS session_id VARCHAR(128)`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS username VARCHAR(255)`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS user_email VARCHAR(255)`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS user_role VARCHAR(100)`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS access_jti VARCHAR(128)`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS refresh_token_hash VARCHAR(128)`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS previous_refresh_hash VARCHAR(128)`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS device_id VARCHAR(128)`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS device_name VARCHAR(255)`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS device_type VARCHAR(64)`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS os_name VARCHAR(100)`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS browser_name VARCHAR(100)`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS ip_address VARCHAR(64) DEFAULT 'unknown'`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS user_agent TEXT`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS client_source VARCHAR(32) DEFAULT 'browser_reported'`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS status VARCHAR(32) NOT NULL DEFAULT 'active'`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS refresh_expires_at TIMESTAMPTZ`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS revoked_by INT`,
      `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS revoke_reason VARCHAR(255)`,
      `DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'id'
        ) THEN
          ALTER TABLE user_sessions ADD COLUMN id BIGSERIAL;
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'is_revoked'
        ) THEN
          EXECUTE 'UPDATE user_sessions SET status = CASE WHEN is_revoked = TRUE THEN ''revoked'' ELSE COALESCE(NULLIF(status, ''''), ''active'') END';
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'jti'
        ) THEN
          EXECUTE 'UPDATE user_sessions SET access_jti = COALESCE(access_jti, jti) WHERE access_jti IS NULL';
          BEGIN
            EXECUTE 'ALTER TABLE user_sessions ALTER COLUMN jti DROP NOT NULL';
          EXCEPTION WHEN OTHERS THEN NULL;
          END;
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'token_jti'
        ) THEN
          EXECUTE 'UPDATE user_sessions SET access_jti = COALESCE(access_jti, token_jti) WHERE access_jti IS NULL';
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'token_hash'
        ) THEN
          EXECUTE 'UPDATE user_sessions SET access_jti = COALESCE(access_jti, token_hash) WHERE access_jti IS NULL';
          BEGIN
            EXECUTE 'ALTER TABLE user_sessions ALTER COLUMN token_hash DROP NOT NULL';
          EXCEPTION WHEN OTHERS THEN NULL;
          END;
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'user_email'
        ) THEN
          BEGIN
            EXECUTE 'ALTER TABLE user_sessions ALTER COLUMN user_email DROP NOT NULL';
          EXCEPTION WHEN OTHERS THEN NULL;
          END;
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'user_role'
        ) THEN
          BEGIN
            EXECUTE 'ALTER TABLE user_sessions ALTER COLUMN user_role DROP NOT NULL';
          EXCEPTION WHEN OTHERS THEN NULL;
          END;
        END IF;

        BEGIN
          ALTER TABLE user_sessions ALTER COLUMN expires_at DROP NOT NULL;
        EXCEPTION WHEN OTHERS THEN NULL;
        END;

        UPDATE user_sessions SET session_id = 'legacy_' || COALESCE(id::text, md5(random()::text)) WHERE session_id IS NULL;
        UPDATE user_sessions SET status = 'active' WHERE status IS NULL;
      END $$`,
      `CREATE INDEX IF NOT EXISTS idx_user_sessions_user_status ON user_sessions(user_id, status)`,
      `CREATE INDEX IF NOT EXISTS idx_user_sessions_refresh_hash ON user_sessions(refresh_token_hash) WHERE refresh_token_hash IS NOT NULL`,
      `CREATE INDEX IF NOT EXISTS idx_user_sessions_prev_refresh_hash ON user_sessions(previous_refresh_hash) WHERE previous_refresh_hash IS NOT NULL`,
      `DO $$
      BEGIN
        CREATE UNIQUE INDEX IF NOT EXISTS uq_user_sessions_session_id ON user_sessions(session_id) WHERE session_id IS NOT NULL;
      EXCEPTION WHEN unique_violation THEN
        CREATE INDEX IF NOT EXISTS idx_user_sessions_session_id ON user_sessions(session_id);
      END $$`,
      `DO $$
      BEGIN
        CREATE UNIQUE INDEX IF NOT EXISTS uq_user_sessions_access_jti ON user_sessions(access_jti) WHERE access_jti IS NOT NULL;
      EXCEPTION WHEN unique_violation THEN
        CREATE INDEX IF NOT EXISTS idx_user_sessions_access_jti ON user_sessions(access_jti);
      END $$`,
      `DO $$
      BEGIN
        CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower_trim ON users (LOWER(TRIM(email)));
      EXCEPTION WHEN unique_violation THEN
        CREATE INDEX IF NOT EXISTS idx_users_email_lower_trim ON users (LOWER(TRIM(email)));
      END $$`,
      `DO $$
      BEGIN
        CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username_lower_trim ON users (LOWER(TRIM(username))) WHERE username IS NOT NULL AND TRIM(username) <> '';
      EXCEPTION WHEN unique_violation THEN
        CREATE INDEX IF NOT EXISTS idx_users_username_lower_trim ON users (LOWER(TRIM(username))) WHERE username IS NOT NULL AND TRIM(username) <> '';
      END $$`,
      `DO $$
      BEGIN
        PERFORM setval(pg_get_serial_sequence('users', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM users), 1), 1), TRUE);
      EXCEPTION WHEN OTHERS THEN NULL;
      END $$`,
    ],
  },
  {
    version: '011_schema_reconciliation_and_security_alignment',
    name: 'Full PostgreSQL Schema Reconciliation for State Store, Auth & Enterprise Security Tables',
    description:
      'Idempotently reconciles any schema drift between Alembic (db:init), legacy migration 001, and enterprise security repositories across nexora_app_state, users, user_sessions, user_login_history, user_device_history, user_activity_logs, security_events, security_settings, database_backup_history, and revoked_tokens without altering or deleting existing rows.',
    statements: [
      // 1. Ensure nexora_app_state uses canonical `state_data` JSONB while remaining backward-compatible with legacy `payload`
      `CREATE TABLE IF NOT EXISTS nexora_app_state (
        state_key VARCHAR(120) PRIMARY KEY,
        state_data JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `ALTER TABLE nexora_app_state ADD COLUMN IF NOT EXISTS state_data JSONB DEFAULT '{}'::jsonb`,
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'nexora_app_state' AND column_name = 'payload'
        ) THEN
          EXECUTE 'UPDATE nexora_app_state SET state_data = COALESCE(state_data, payload, ''{}''::jsonb) WHERE state_data IS NULL';
          BEGIN
            EXECUTE 'ALTER TABLE nexora_app_state ALTER COLUMN payload DROP NOT NULL';
          EXCEPTION WHEN OTHERS THEN NULL;
          END;
        END IF;
        UPDATE nexora_app_state SET state_data = '{}'::jsonb WHERE state_data IS NULL;
        BEGIN
          ALTER TABLE nexora_app_state ALTER COLUMN state_data SET DEFAULT '{}'::jsonb;
          ALTER TABLE nexora_app_state ALTER COLUMN state_data SET NOT NULL;
        EXCEPTION WHEN OTHERS THEN NULL;
        END;
      END $$`,

      // 2. Align enterprise security tables created by legacy 001 vs 20261120_enterprise_security.sql / securityStore.ts
      `CREATE TABLE IF NOT EXISTS user_device_history (
        id BIGSERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        device_id VARCHAR(128) NOT NULL,
        device_name VARCHAR(255) NOT NULL,
        device_type VARCHAR(64) NOT NULL DEFAULT 'Desktop',
        os_name VARCHAR(100),
        os_version VARCHAR(64),
        browser_name VARCHAR(100),
        browser_version VARCHAR(64),
        user_agent TEXT,
        client_source VARCHAR(32) NOT NULL DEFAULT 'browser_reported',
        verified_machine_name VARCHAR(255),
        first_ip_address VARCHAR(64),
        last_ip_address VARCHAR(64),
        first_login_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_login_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        login_count INT NOT NULL DEFAULT 1,
        trust_status VARCHAR(32) NOT NULL DEFAULT 'trusted',
        blocked_at TIMESTAMPTZ,
        blocked_by INT,
        block_reason VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, device_id)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_udh_user_id ON user_device_history(user_id)`,

      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS username VARCHAR(255)`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS email VARCHAR(255)`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS user_role VARCHAR(100)`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS session_id VARCHAR(128)`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS event_type VARCHAR(40) NOT NULL DEFAULT 'LOGIN'`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS login_status VARCHAR(32) NOT NULL DEFAULT 'SUCCESS'`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS device_id VARCHAR(128)`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS device_name VARCHAR(255)`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS os_version VARCHAR(64)`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS browser_version VARCHAR(64)`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS client_source VARCHAR(32) NOT NULL DEFAULT 'browser_reported'`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS verified_machine_name VARCHAR(255)`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS login_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS logout_at TIMESTAMPTZ`,
      `ALTER TABLE user_login_history ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user_login_history' AND column_name = 'email_attempted') THEN
          EXECUTE 'UPDATE user_login_history SET email = COALESCE(email, email_attempted) WHERE email IS NULL';
          BEGIN EXECUTE 'ALTER TABLE user_login_history ALTER COLUMN email_attempted DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user_login_history' AND column_name = 'outcome') THEN
          EXECUTE 'UPDATE user_login_history SET login_status = COALESCE(NULLIF(login_status, ''''), UPPER(outcome)) WHERE outcome IS NOT NULL';
          BEGIN EXECUTE 'ALTER TABLE user_login_history ALTER COLUMN outcome DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
        END IF;
      END $$`,

      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS username VARCHAR(255)`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS module_name VARCHAR(100) DEFAULT 'System'`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS action_type VARCHAR(100) DEFAULT 'ACTION'`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS api_endpoint VARCHAR(500)`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS device_id VARCHAR(128)`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS device_name VARCHAR(255)`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS browser_name VARCHAR(100)`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS os_name VARCHAR(100)`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS status VARCHAR(32) DEFAULT 'SUCCESS'`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS response_status_code INT`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS description TEXT`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS before_values JSONB`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS after_values JSONB`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS metadata JSONB`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS prev_hash VARCHAR(128) DEFAULT ''`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS entry_hash VARCHAR(128) DEFAULT ''`,
      `ALTER TABLE user_activity_logs ADD COLUMN IF NOT EXISTS hmac_signature VARCHAR(128) DEFAULT ''`,
      `DO $$
      DECLARE
        col_name TEXT;
      BEGIN
        FOR col_name IN SELECT unnest(ARRAY['event_uid','module','action','previous_hash','event_hash']) LOOP
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user_activity_logs' AND column_name = col_name) THEN
            BEGIN
              EXECUTE format('ALTER TABLE user_activity_logs ALTER COLUMN %I DROP NOT NULL', col_name);
            EXCEPTION WHEN OTHERS THEN NULL;
            END;
          END IF;
        END LOOP;
      END $$`,

      `CREATE TABLE IF NOT EXISTS security_events (
        id BIGSERIAL PRIMARY KEY,
        event_code VARCHAR(100) NOT NULL,
        title VARCHAR(255) NOT NULL,
        severity VARCHAR(16) NOT NULL,
        user_id INT,
        username VARCHAR(255),
        user_email VARCHAR(255),
        ip_address VARCHAR(64) NOT NULL DEFAULT 'unknown',
        device_id VARCHAR(128),
        device_name VARCHAR(255),
        endpoint VARCHAR(500),
        description TEXT NOT NULL,
        details JSONB,
        alert_email_sent BOOLEAN NOT NULL DEFAULT FALSE,
        alert_sent_at TIMESTAMPTZ,
        is_resolved BOOLEAN NOT NULL DEFAULT FALSE,
        resolved_at TIMESTAMPTZ,
        resolved_by INT,
        resolution_notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS security_settings (
        setting_key VARCHAR(128) PRIMARY KEY,
        setting_value JSONB NOT NULL,
        description TEXT,
        updated_by INT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,

      `ALTER TABLE database_backup_history ADD COLUMN IF NOT EXISTS offsite_path TEXT`,
      `ALTER TABLE database_backup_history ADD COLUMN IF NOT EXISTS trigger_type VARCHAR(32) DEFAULT 'manual'`,
      `ALTER TABLE database_backup_history ADD COLUMN IF NOT EXISTS pg_engine VARCHAR(64)`,
      `ALTER TABLE database_backup_history ADD COLUMN IF NOT EXISTS compression_algorithm VARCHAR(32) DEFAULT 'gzip'`,
      `ALTER TABLE database_backup_history ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE database_backup_history ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ`,
      `ALTER TABLE database_backup_history ADD COLUMN IF NOT EXISTS verified_by INT`,
      `ALTER TABLE database_backup_history ADD COLUMN IF NOT EXISTS verification_status VARCHAR(32)`,
      `ALTER TABLE database_backup_history ADD COLUMN IF NOT EXISTS retention_until TIMESTAMPTZ`,
      `ALTER TABLE database_backup_history ADD COLUMN IF NOT EXISTS initiated_by_email VARCHAR(255)`,
      `ALTER TABLE database_backup_history ADD COLUMN IF NOT EXISTS metadata JSONB`,
      `ALTER TABLE database_backup_history ADD COLUMN IF NOT EXISTS encryption_algorithm VARCHAR(64) DEFAULT 'aes-256-gcm'`,
      `DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'database_backup_history' AND column_name = 'checksum_sha256') THEN
          BEGIN EXECUTE 'ALTER TABLE database_backup_history ALTER COLUMN checksum_sha256 DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'database_backup_history' AND column_name = 'initiated_by') THEN
          BEGIN EXECUTE 'ALTER TABLE database_backup_history ALTER COLUMN initiated_by DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
        END IF;
      END $$`,

      `CREATE TABLE IF NOT EXISTS revoked_tokens (
        token_hash VARCHAR(128) PRIMARY KEY,
        expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `ALTER TABLE revoked_tokens ADD COLUMN IF NOT EXISTS token_hash VARCHAR(128)`,
      `ALTER TABLE revoked_tokens ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE revoked_tokens ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
    ],
  },
];



