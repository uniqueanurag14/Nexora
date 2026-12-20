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
  {
    version: '012_complete_unified_schema_parity',
    name: 'Complete unified schema parity across db:init and db:update',
    description:
      'Brings versioned PostgreSQL migrations into 100% parity with runtime DDL (core ERP, inventory/warehouse, invoicing, reorder, audit, email, and assignment priority/date columns).',
    statements: [
      `CREATE TABLE IF NOT EXISTS menu_items (
        id SERIAL PRIMARY KEY,
        code VARCHAR(50) UNIQUE NOT NULL,
        title VARCHAR(100) NOT NULL,
        path VARCHAR(255) NOT NULL,
        icon VARCHAR(50) NOT NULL,
        module_order INT NOT NULL DEFAULT 0,
        is_implemented BOOLEAN NOT NULL DEFAULT TRUE,
        parent_id INT REFERENCES menu_items(id)
      )`,
      `CREATE TABLE IF NOT EXISTS stock_balances (
        id SERIAL PRIMARY KEY,
        item_id INT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
        location VARCHAR(100) NOT NULL DEFAULT 'Main Warehouse',
        quantity_on_hand NUMERIC(12, 2) NOT NULL DEFAULT 0,
        quantity_reserved NUMERIC(12, 2) NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT uq_item_location UNIQUE (item_id, location)
      )`,
      `CREATE TABLE IF NOT EXISTS stock_transactions (
        id SERIAL PRIMARY KEY,
        reference_no VARCHAR(100) UNIQUE NOT NULL,
        item_id INT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
        type VARCHAR(50) NOT NULL,
        quantity NUMERIC(12, 2) NOT NULL,
        unit_price NUMERIC(12, 2) DEFAULT 0,
        reference_type VARCHAR(50),
        reference_id VARCHAR(100),
        location_from VARCHAR(100),
        location_to VARCHAR(100),
        notes TEXT,
        created_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS reorder_requests (
        id SERIAL PRIMARY KEY,
        reference_no VARCHAR(100) UNIQUE NOT NULL,
        item_id INT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
        supplier_id INT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
        requested_quantity NUMERIC(12, 2) NOT NULL,
        agreed_quantity NUMERIC(12, 2),
        proposed_unit_price NUMERIC(12, 2) NOT NULL,
        final_unit_price NUMERIC(12, 2),
        status VARCHAR(50) NOT NULL DEFAULT 'pending',
        token_hash VARCHAR(64) UNIQUE NOT NULL,
        token_expiry TIMESTAMPTZ NOT NULL,
        delivery_date VARCHAR(50),
        notes TEXT,
        rejection_reason TEXT,
        email_sent_at TIMESTAMPTZ,
        email_status VARCHAR(50) DEFAULT 'pending',
        email_error TEXT,
        created_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS reorder_negotiations (
        id SERIAL PRIMARY KEY,
        reorder_id INT NOT NULL REFERENCES reorder_requests(id) ON DELETE CASCADE,
        sender_type VARCHAR(50) NOT NULL,
        proposed_quantity NUMERIC(12, 2) NOT NULL,
        proposed_unit_price NUMERIC(12, 2) NOT NULL,
        proposed_delivery_date VARCHAR(50),
        notes TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS invoices (
        id VARCHAR(100) PRIMARY KEY,
        invoice_number VARCHAR(100) UNIQUE NOT NULL,
        customer_name VARCHAR(255) NOT NULL,
        customer_email VARCHAR(255),
        customer_phone VARCHAR(50),
        customer_address TEXT,
        issue_date VARCHAR(50) NOT NULL,
        due_date VARCHAR(50) NOT NULL,
        status VARCHAR(50) NOT NULL DEFAULT 'draft',
        subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
        tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
        tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
        discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
        total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
        amount_paid NUMERIC(12, 2) NOT NULL DEFAULT 0,
        balance_due NUMERIC(12, 2) NOT NULL DEFAULT 0,
        payment_terms VARCHAR(100) DEFAULT 'Net 30',
        notes TEXT,
        created_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS invoice_items (
        id SERIAL PRIMARY KEY,
        invoice_id VARCHAR(100) NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
        item_id INT REFERENCES inventory_items(id) ON DELETE SET NULL,
        description TEXT NOT NULL,
        quantity NUMERIC(12, 2) NOT NULL,
        unit_price NUMERIC(12, 2) NOT NULL,
        tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
        total_price NUMERIC(12, 2) NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS payments (
        id SERIAL PRIMARY KEY,
        invoice_id VARCHAR(100) NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
        payment_number VARCHAR(100) UNIQUE NOT NULL,
        amount NUMERIC(12, 2) NOT NULL,
        payment_date VARCHAR(50) NOT NULL,
        payment_method VARCHAR(50) NOT NULL,
        reference_note TEXT,
        status VARCHAR(50) DEFAULT 'completed',
        created_by VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS email_logs (
        id SERIAL PRIMARY KEY,
        to_email VARCHAR(255) NOT NULL,
        subject VARCHAR(255) NOT NULL,
        event_type VARCHAR(100) NOT NULL,
        status VARCHAR(50) NOT NULL,
        message_id VARCHAR(255),
        error_message TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_email_logs_to ON email_logs(to_email)`,
      `CREATE TABLE IF NOT EXISTS supplier_approvals (
        id SERIAL PRIMARY KEY,
        supplier_id INT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
        action VARCHAR(50) NOT NULL,
        actor_id INT REFERENCES users(id) ON DELETE SET NULL,
        actor_name VARCHAR(255) NOT NULL,
        actor_role VARCHAR(50) NOT NULL,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_supplier_approvals_supplier_id ON supplier_approvals(supplier_id)`,
      `CREATE TABLE IF NOT EXISTS purchase_request_items (
        id SERIAL PRIMARY KEY,
        pr_id INT NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
        item_id INT REFERENCES inventory_items(id) ON DELETE SET NULL,
        item_code VARCHAR(100) NOT NULL,
        item_name VARCHAR(255) NOT NULL,
        uom VARCHAR(50),
        quantity NUMERIC(12, 2) NOT NULL,
        estimated_unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
        total_price NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
        specifications TEXT,
        preferred_supplier_id INT REFERENCES suppliers(id) ON DELETE SET NULL,
        preferred_supplier_name VARCHAR(255),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_purchase_request_items_pr_id ON purchase_request_items(pr_id)`,
      `CREATE TABLE IF NOT EXISTS purchase_request_approvals (
        id SERIAL PRIMARY KEY,
        pr_id INT NOT NULL REFERENCES purchase_requests(id) ON DELETE CASCADE,
        action VARCHAR(50) NOT NULL,
        actor_id INT REFERENCES users(id) ON DELETE SET NULL,
        actor_name VARCHAR(255) NOT NULL,
        actor_role VARCHAR(50) NOT NULL,
        comments TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_purchase_request_approvals_pr_id ON purchase_request_approvals(pr_id)`,
      `CREATE TABLE IF NOT EXISTS audit_trail (
        id BIGSERIAL PRIMARY KEY,
        actor_user_id INT,
        actor_email VARCHAR(255),
        action VARCHAR(120) NOT NULL,
        module VARCHAR(120) NOT NULL,
        details TEXT,
        ip_address VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_audit_trail_created_at ON audit_trail(created_at DESC)`,
      `CREATE TABLE IF NOT EXISTS pending_email_changes (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL,
        old_email VARCHAR(255) NOT NULL,
        new_email VARCHAR(255) NOT NULL,
        token_hash VARCHAR(128) UNIQUE NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS inventory_categories (
        id SERIAL PRIMARY KEY,
        code VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(150) UNIQUE NOT NULL,
        description TEXT,
        parent_id INT REFERENCES inventory_categories(id) ON DELETE SET NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS units_of_measure (
        id SERIAL PRIMARY KEY,
        code VARCHAR(32) UNIQUE NOT NULL,
        name VARCHAR(100) NOT NULL,
        abbreviation VARCHAR(32) NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS stock_transfers (
        id SERIAL PRIMARY KEY,
        transfer_number VARCHAR(100) UNIQUE NOT NULL,
        source_warehouse_id INT NOT NULL,
        destination_warehouse_id INT NOT NULL,
        status VARCHAR(40) NOT NULL DEFAULT 'pending',
        notes TEXT,
        items JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_by VARCHAR(255),
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS stock_verifications (
        id SERIAL PRIMARY KEY,
        verification_number VARCHAR(100) UNIQUE NOT NULL,
        warehouse_id INT NOT NULL,
        status VARCHAR(40) NOT NULL DEFAULT 'in_progress',
        notes TEXT,
        items JSONB NOT NULL DEFAULT '[]'::jsonb,
        verified_by VARCHAR(255),
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE TABLE IF NOT EXISTS work_order_operations (
        id SERIAL PRIMARY KEY,
        work_order_id INT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
        sequence_no INT NOT NULL DEFAULT 1,
        operation_name VARCHAR(200) NOT NULL,
        workstation VARCHAR(150),
        assigned_team VARCHAR(150),
        target_qty NUMERIC(12, 2) NOT NULL DEFAULT 0,
        completed_qty NUMERIC(12, 2) NOT NULL DEFAULT 0,
        status VARCHAR(40) NOT NULL DEFAULT 'pending',
        started_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_wo_operations_wo_id ON work_order_operations(work_order_id)`,
      `CREATE TABLE IF NOT EXISTS product_readiness_stages (
        id SERIAL PRIMARY KEY,
        stage_code VARCHAR(60) UNIQUE NOT NULL,
        stage_name VARCHAR(150) NOT NULL,
        sequence_order INT NOT NULL DEFAULT 1,
        default_team_id INT REFERENCES production_teams(id) ON DELETE SET NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `ALTER TABLE employee_operation_assignments ADD COLUMN IF NOT EXISTS priority VARCHAR(20) NOT NULL DEFAULT 'medium'`,
      `ALTER TABLE employee_operation_assignments ADD COLUMN IF NOT EXISTS assignment_date DATE`,
      `CREATE INDEX IF NOT EXISTS idx_eoa_assignment_date ON employee_operation_assignments(assignment_date)`,
      `CREATE INDEX IF NOT EXISTS idx_users_role_lower ON users (LOWER(TRIM(role)))`,
    ],
  },
  {
    version: '013_system_bootstrap_state',
    name: 'System Bootstrap State and Database Management Audit Logs',
    description:
      'Adds authoritative tracking for one-time Super Admin bootstrap completion and database management CLI audit logs.',
    statements: [
      `CREATE TABLE IF NOT EXISTS system_bootstrap_state (
        bootstrap_key VARCHAR(80) PRIMARY KEY,
        status VARCHAR(30) NOT NULL DEFAULT 'pending',
        super_admin_user_id INT REFERENCES users(id) ON DELETE SET NULL,
        super_admin_email VARCHAR(255),
        completed_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        notes TEXT DEFAULT ''
      )`,
      `CREATE TABLE IF NOT EXISTS database_management_logs (
        id BIGSERIAL PRIMARY KEY,
        action VARCHAR(40) NOT NULL,
        target_database VARCHAR(120) NOT NULL,
        environment VARCHAR(40) NOT NULL,
        operator_email VARCHAR(255) NOT NULL,
        backup_uid VARCHAR(120),
        status VARCHAR(30) NOT NULL,
        details TEXT DEFAULT '',
        executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_db_mgmt_logs_action_at ON database_management_logs(action, executed_at DESC)`,
    ],
  },
  {
    version: '014_rbac_permissions_and_settings_schema_reconciliation',
    name: 'RBAC Roles, Permissions, Role-Permissions & System Settings Schema Reconciliation',
    description:
      'Safely and idempotently reconciles permissions.description, permissions.id, permissions.category, role_permissions.(id, role_id, permission_id, role_code, permission_code), system_settings.(setting_key, setting_value), roles, and audit_trail across legacy 001/Alembic/db.ts schemas without dropping tables or overwriting existing configuration.',
    statements: [
      // 1. Roles table reconciliation
      `CREATE TABLE IF NOT EXISTS roles (
        id SERIAL PRIMARY KEY,
        name VARCHAR(150) NOT NULL,
        code VARCHAR(80) UNIQUE NOT NULL,
        description TEXT DEFAULT '',
        is_system BOOLEAN NOT NULL DEFAULT FALSE,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `ALTER TABLE roles ADD COLUMN IF NOT EXISTS id BIGSERIAL`,
      `ALTER TABLE roles ADD COLUMN IF NOT EXISTS name VARCHAR(150)`,
      `ALTER TABLE roles ADD COLUMN IF NOT EXISTS code VARCHAR(80)`,
      `ALTER TABLE roles ADD COLUMN IF NOT EXISTS description TEXT DEFAULT ''`,
      `ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT FALSE`,
      `ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE`,
      `ALTER TABLE roles ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE roles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `DO $$
      BEGIN
        UPDATE roles SET name = code WHERE name IS NULL AND code IS NOT NULL;
      END $$`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_id ON roles(id)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_code ON roles(code)`,

      // 2. Permissions table reconciliation (fixes missing description/id/category without overwriting existing rows)
      `CREATE TABLE IF NOT EXISTS permissions (
        id SERIAL PRIMARY KEY,
        code VARCHAR(120) UNIQUE NOT NULL,
        name VARCHAR(200) NOT NULL,
        module VARCHAR(100) NOT NULL,
        category VARCHAR(50) NOT NULL DEFAULT 'action',
        description TEXT
      )`,
      `ALTER TABLE permissions ADD COLUMN IF NOT EXISTS id BIGSERIAL`,
      `ALTER TABLE permissions ADD COLUMN IF NOT EXISTS code VARCHAR(120)`,
      `ALTER TABLE permissions ADD COLUMN IF NOT EXISTS name VARCHAR(200)`,
      `ALTER TABLE permissions ADD COLUMN IF NOT EXISTS module VARCHAR(100)`,
      `ALTER TABLE permissions ADD COLUMN IF NOT EXISTS category VARCHAR(50) NOT NULL DEFAULT 'action'`,
      `ALTER TABLE permissions ADD COLUMN IF NOT EXISTS description TEXT`,
      `DO $$
      BEGIN
        UPDATE permissions
        SET name = COALESCE(NULLIF(TRIM(name), ''), code)
        WHERE name IS NULL;

        UPDATE permissions
        SET module = 'General'
        WHERE module IS NULL;

        UPDATE permissions
        SET description = CONCAT(COALESCE(NULLIF(TRIM(category), ''), 'action'), ': ', COALESCE(NULLIF(TRIM(name), ''), code))
        WHERE description IS NULL;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'permissions' AND column_name = 'action'
        ) THEN
          BEGIN
            EXECUTE 'ALTER TABLE permissions ALTER COLUMN action DROP NOT NULL';
          EXCEPTION WHEN OTHERS THEN NULL;
          END;
        END IF;
      END $$`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_permissions_id ON permissions(id)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_permissions_code ON permissions(code)`,

      // 3. Role-Permissions junction reconciliation (supports legacy role_code/permission_code, Alembic role/permission_code, and role_id/permission_id)
      `CREATE TABLE IF NOT EXISTS role_permissions (
        id SERIAL PRIMARY KEY,
        role_id INT REFERENCES roles(id) ON DELETE CASCADE,
        permission_id INT REFERENCES permissions(id) ON DELETE CASCADE,
        role_code VARCHAR(80),
        permission_code VARCHAR(120),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (role_id, permission_id)
      )`,
      `ALTER TABLE role_permissions ADD COLUMN IF NOT EXISTS id BIGSERIAL`,
      `ALTER TABLE role_permissions ADD COLUMN IF NOT EXISTS role_id INT`,
      `ALTER TABLE role_permissions ADD COLUMN IF NOT EXISTS permission_id INT`,
      `ALTER TABLE role_permissions ADD COLUMN IF NOT EXISTS role_code VARCHAR(80)`,
      `ALTER TABLE role_permissions ADD COLUMN IF NOT EXISTS permission_code VARCHAR(120)`,
      `ALTER TABLE role_permissions ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'role_permissions' AND column_name = 'role'
        ) THEN
          BEGIN EXECUTE 'ALTER TABLE role_permissions ALTER COLUMN role DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
          EXECUTE '
            UPDATE role_permissions rp
            SET role_code = COALESCE(NULLIF(TRIM(rp.role_code), ''''), rp.role)
            WHERE (rp.role_code IS NULL OR TRIM(rp.role_code) = '''') AND rp.role IS NOT NULL
          ';
        END IF;

        BEGIN EXECUTE 'ALTER TABLE role_permissions ALTER COLUMN role_code DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
        BEGIN EXECUTE 'ALTER TABLE role_permissions ALTER COLUMN permission_code DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;

        UPDATE role_permissions rp
        SET role_id = r.id
        FROM roles r
        WHERE rp.role_id IS NULL
          AND rp.role_code IS NOT NULL
          AND LOWER(TRIM(rp.role_code)) = LOWER(TRIM(r.code))
          AND NOT EXISTS (
            SELECT 1 FROM role_permissions dup
            WHERE dup.ctid <> rp.ctid
              AND dup.role_id = r.id
              AND (
                (rp.permission_id IS NOT NULL AND dup.permission_id = rp.permission_id)
                OR (rp.permission_code IS NOT NULL AND dup.permission_code IS NOT NULL AND LOWER(TRIM(dup.permission_code)) = LOWER(TRIM(rp.permission_code)))
              )
          );

        UPDATE role_permissions rp
        SET permission_id = p.id
        FROM permissions p
        WHERE rp.permission_id IS NULL
          AND rp.permission_code IS NOT NULL
          AND LOWER(TRIM(rp.permission_code)) = LOWER(TRIM(p.code))
          AND NOT EXISTS (
            SELECT 1 FROM role_permissions dup
            WHERE dup.ctid <> rp.ctid
              AND dup.permission_id = p.id
              AND rp.role_id IS NOT NULL
              AND dup.role_id = rp.role_id
          );

        UPDATE role_permissions rp
        SET role_code = r.code
        FROM roles r
        WHERE rp.role_code IS NULL
          AND rp.role_id = r.id;

        UPDATE role_permissions rp
        SET permission_code = p.code
        FROM permissions p
        WHERE rp.permission_code IS NULL
          AND rp.permission_id = p.id;
      END $$`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_role_permissions_id ON role_permissions(id)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_role_permissions_role_id_perm_id ON role_permissions(role_id, permission_id)`,
      `CREATE INDEX IF NOT EXISTS idx_role_permissions_role_id ON role_permissions(role_id)`,
      `CREATE INDEX IF NOT EXISTS idx_role_permissions_permission_id ON role_permissions(permission_id)`,

      // 4. System Settings reconciliation (supports legacy key/value, 001 setting_key/value_json, and setting_key/setting_value)
      `CREATE TABLE IF NOT EXISTS system_settings (
        setting_key VARCHAR(128) PRIMARY KEY,
        setting_value TEXT NOT NULL DEFAULT '',
        category VARCHAR(80) NOT NULL DEFAULT 'general',
        value_json JSONB,
        updated_by VARCHAR(255),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS setting_key VARCHAR(128)`,
      `ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS setting_value TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS category VARCHAR(80) NOT NULL DEFAULT 'general'`,
      `ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS value_json JSONB`,
      `ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS updated_by VARCHAR(255)`,
      `ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'system_settings' AND column_name = 'key'
        ) THEN
          BEGIN EXECUTE 'ALTER TABLE system_settings ALTER COLUMN "key" DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
          EXECUTE '
            UPDATE system_settings
            SET setting_key = COALESCE(NULLIF(TRIM(setting_key), ''''), "key")
            WHERE (setting_key IS NULL OR TRIM(setting_key) = '''') AND "key" IS NOT NULL
          ';
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'system_settings' AND column_name = 'value'
        ) THEN
          BEGIN EXECUTE 'ALTER TABLE system_settings ALTER COLUMN "value" DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
          EXECUTE '
            UPDATE system_settings
            SET setting_value = COALESCE(NULLIF(setting_value, ''''), "value", '''')
            WHERE (setting_value IS NULL OR setting_value = '''') AND "value" IS NOT NULL
          ';
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'system_settings' AND column_name = 'value_json'
        ) THEN
          BEGIN EXECUTE 'ALTER TABLE system_settings ALTER COLUMN value_json DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
          EXECUTE '
            UPDATE system_settings
            SET setting_value = COALESCE(NULLIF(setting_value, ''''), value_json #>> ''{}'', value_json::text, '''')
            WHERE (setting_value IS NULL OR setting_value = '''') AND value_json IS NOT NULL
          ';
        END IF;
      END $$`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_system_settings_setting_key ON system_settings(setting_key)`,

      // 5. Audit Trail reconciliation (ensures actor_user_id, actor_email, created_at exist alongside legacy user_id/user_email/timestamp)
      `CREATE TABLE IF NOT EXISTS audit_trail (
        id BIGSERIAL PRIMARY KEY,
        actor_user_id INT,
        actor_email VARCHAR(255),
        action VARCHAR(120) NOT NULL,
        module VARCHAR(120) NOT NULL,
        details TEXT,
        ip_address VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS id BIGSERIAL`,
      `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS actor_user_id INT`,
      `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS actor_email VARCHAR(255)`,
      `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS action VARCHAR(120)`,
      `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS module VARCHAR(120)`,
      `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS details TEXT`,
      `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS ip_address VARCHAR(64)`,
      `ALTER TABLE audit_trail ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'audit_trail' AND column_name = 'user_id'
        ) THEN
          EXECUTE 'UPDATE audit_trail SET actor_user_id = COALESCE(actor_user_id, user_id) WHERE actor_user_id IS NULL';
        END IF;
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'audit_trail' AND column_name = 'user_email'
        ) THEN
          EXECUTE 'UPDATE audit_trail SET actor_email = COALESCE(actor_email, user_email) WHERE actor_email IS NULL';
        END IF;
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'audit_trail' AND column_name = 'timestamp'
        ) THEN
          BEGIN EXECUTE 'ALTER TABLE audit_trail ALTER COLUMN "timestamp" DROP NOT NULL'; EXCEPTION WHEN OTHERS THEN NULL; END;
          EXECUTE 'UPDATE audit_trail SET created_at = COALESCE(created_at, "timestamp", NOW()) WHERE created_at IS NULL';
        END IF;
      END $$`,
      `CREATE INDEX IF NOT EXISTS idx_audit_trail_created_at ON audit_trail(created_at DESC)`,
    ],
  },
  {
    version: '015_comprehensive_schema_parity_and_index_cleanup',
    name: 'Comprehensive Runtime Schema Parity & Redundant Index Cleanup',
    description:
      'Brings all ERP, Warehouse, Procurement, BOM/Production, Readiness, Overtime, Performance Snapshot, and Dashboard Notification tables into 100% column, constraint, data-type, and trigger-sync parity with runtime queries, while safely removing duplicate non-constraint unique indexes when backed by primary/unique constraint indexes.',
    statements: [
      // 1. Suppliers & Supplier Extensions parity
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS code VARCHAR(50)`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS name VARCHAR(255)`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS category VARCHAR(120)`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS tax_id VARCHAR(100)`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS contact_first_name VARCHAR(120)`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS contact_last_name VARCHAR(120)`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS address_line1 TEXT`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS address_line2 TEXT`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS postal_code VARCHAR(30)`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS website VARCHAR(255)`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS approval_status VARCHAR(50) DEFAULT 'approved'`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS approval_notes TEXT`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS approved_by VARCHAR(255)`,
      `ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS rejection_reason TEXT`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE suppliers ALTER COLUMN supplier_code DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        BEGIN ALTER TABLE suppliers ALTER COLUMN supplier_name DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        BEGIN ALTER TABLE suppliers ALTER COLUMN email DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        UPDATE suppliers SET code = COALESCE(NULLIF(TRIM(code), ''), supplier_code) WHERE code IS NULL OR TRIM(code) = '';
        UPDATE suppliers SET supplier_code = COALESCE(NULLIF(TRIM(supplier_code), ''), code) WHERE supplier_code IS NULL OR TRIM(supplier_code) = '';
        UPDATE suppliers SET name = COALESCE(NULLIF(TRIM(name), ''), supplier_name) WHERE name IS NULL OR TRIM(name) = '';
        UPDATE suppliers SET supplier_name = COALESCE(NULLIF(TRIM(supplier_name), ''), name) WHERE supplier_name IS NULL OR TRIM(supplier_name) = '';
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_suppliers_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.code := COALESCE(NULLIF(TRIM(NEW.code), ''), NEW.supplier_code);
        NEW.supplier_code := COALESCE(NULLIF(TRIM(NEW.supplier_code), ''), NEW.code);
        NEW.name := COALESCE(NULLIF(TRIM(NEW.name), ''), NEW.supplier_name);
        NEW.supplier_name := COALESCE(NULLIF(TRIM(NEW.supplier_name), ''), NEW.name);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_suppliers_cols ON suppliers`,
      `CREATE TRIGGER trg_nexora_sync_suppliers_cols BEFORE INSERT OR UPDATE ON suppliers FOR EACH ROW EXECUTE FUNCTION nexora_sync_suppliers_cols()`,
      `DO $$
      BEGIN
        CREATE UNIQUE INDEX IF NOT EXISTS uq_suppliers_code ON suppliers(code);
      EXCEPTION WHEN unique_violation THEN
        CREATE INDEX IF NOT EXISTS idx_suppliers_code_nonuniq ON suppliers(code);
      END $$`,

      `ALTER TABLE supplier_contacts ADD COLUMN IF NOT EXISTS full_name VARCHAR(200)`,
      `ALTER TABLE supplier_contacts ADD COLUMN IF NOT EXISTS department VARCHAR(120)`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE supplier_contacts ALTER COLUMN contact_name DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        UPDATE supplier_contacts SET full_name = COALESCE(NULLIF(TRIM(full_name), ''), contact_name) WHERE full_name IS NULL OR TRIM(full_name) = '';
        UPDATE supplier_contacts SET contact_name = COALESCE(NULLIF(TRIM(contact_name), ''), full_name) WHERE contact_name IS NULL OR TRIM(contact_name) = '';
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_supplier_contacts_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.full_name := COALESCE(NULLIF(TRIM(NEW.full_name), ''), NEW.contact_name);
        NEW.contact_name := COALESCE(NULLIF(TRIM(NEW.contact_name), ''), NEW.full_name);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_supplier_contacts_cols ON supplier_contacts`,
      `CREATE TRIGGER trg_nexora_sync_supplier_contacts_cols BEFORE INSERT OR UPDATE ON supplier_contacts FOR EACH ROW EXECUTE FUNCTION nexora_sync_supplier_contacts_cols()`,

      `ALTER TABLE supplier_agreements ADD COLUMN IF NOT EXISTS agreement_type VARCHAR(80) NOT NULL DEFAULT 'Supply Contract'`,
      `ALTER TABLE supplier_agreements ADD COLUMN IF NOT EXISTS currency VARCHAR(16) NOT NULL DEFAULT 'INR'`,

      `ALTER TABLE supplier_history ADD COLUMN IF NOT EXISTS reference_no VARCHAR(120)`,
      `ALTER TABLE supplier_history ADD COLUMN IF NOT EXISTS details TEXT`,
      `ALTER TABLE supplier_history ADD COLUMN IF NOT EXISTS actor_name VARCHAR(255)`,
      `ALTER TABLE supplier_history ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `DO $$
      BEGIN
        UPDATE supplier_history SET reference_no = COALESCE(reference_no, reference_code) WHERE reference_no IS NULL;
        UPDATE supplier_history SET actor_name = COALESCE(actor_name, performed_by) WHERE actor_name IS NULL;
        UPDATE supplier_history SET created_at = COALESCE(created_at, event_at, NOW()) WHERE created_at IS NULL;
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_supplier_history_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.reference_no := COALESCE(NEW.reference_no, NEW.reference_code);
        NEW.reference_code := COALESCE(NEW.reference_code, NEW.reference_no);
        NEW.actor_name := COALESCE(NEW.actor_name, NEW.performed_by);
        NEW.performed_by := COALESCE(NEW.performed_by, NEW.actor_name);
        NEW.created_at := COALESCE(NEW.created_at, NEW.event_at, NOW());
        NEW.event_at := COALESCE(NEW.event_at, NEW.created_at, NOW());
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_supplier_history_cols ON supplier_history`,
      `CREATE TRIGGER trg_nexora_sync_supplier_history_cols BEFORE INSERT OR UPDATE ON supplier_history FOR EACH ROW EXECUTE FUNCTION nexora_sync_supplier_history_cols()`,

      // 2. Warehouses, Warehouse Locations & Inventory Items parity
      `ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS code VARCHAR(50)`,
      `ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS name VARCHAR(200)`,
      `ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS contact_details TEXT`,
      `ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS manager_email VARCHAR(255)`,
      `ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS manager_phone VARCHAR(50)`,
      `ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS warehouse_type VARCHAR(80) NOT NULL DEFAULT 'Distribution Center'`,
      `ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS capacity NUMERIC(14, 2) NOT NULL DEFAULT 0`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE warehouses ALTER COLUMN warehouse_code DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        BEGIN ALTER TABLE warehouses ALTER COLUMN warehouse_name DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        UPDATE warehouses SET code = COALESCE(NULLIF(TRIM(code), ''), warehouse_code) WHERE code IS NULL OR TRIM(code) = '';
        UPDATE warehouses SET warehouse_code = COALESCE(NULLIF(TRIM(warehouse_code), ''), code) WHERE warehouse_code IS NULL OR TRIM(warehouse_code) = '';
        UPDATE warehouses SET name = COALESCE(NULLIF(TRIM(name), ''), warehouse_name) WHERE name IS NULL OR TRIM(name) = '';
        UPDATE warehouses SET warehouse_name = COALESCE(NULLIF(TRIM(warehouse_name), ''), name) WHERE warehouse_name IS NULL OR TRIM(warehouse_name) = '';
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_warehouses_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.code := COALESCE(NULLIF(TRIM(NEW.code), ''), NEW.warehouse_code);
        NEW.warehouse_code := COALESCE(NULLIF(TRIM(NEW.warehouse_code), ''), NEW.code);
        NEW.name := COALESCE(NULLIF(TRIM(NEW.name), ''), NEW.warehouse_name);
        NEW.warehouse_name := COALESCE(NULLIF(TRIM(NEW.warehouse_name), ''), NEW.name);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_warehouses_cols ON warehouses`,
      `CREATE TRIGGER trg_nexora_sync_warehouses_cols BEFORE INSERT OR UPDATE ON warehouses FOR EACH ROW EXECUTE FUNCTION nexora_sync_warehouses_cols()`,
      `DO $$
      BEGIN
        CREATE UNIQUE INDEX IF NOT EXISTS uq_warehouses_code ON warehouses(code);
      EXCEPTION WHEN unique_violation THEN
        CREATE INDEX IF NOT EXISTS idx_warehouses_code_nonuniq ON warehouses(code);
      END $$`,

      `ALTER TABLE warehouse_locations ADD COLUMN IF NOT EXISTS aisle VARCHAR(40)`,
      `ALTER TABLE warehouse_locations ADD COLUMN IF NOT EXISTS location_type VARCHAR(60) NOT NULL DEFAULT 'Storage'`,
      `ALTER TABLE warehouse_locations ADD COLUMN IF NOT EXISTS notes TEXT`,

      `ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS code VARCHAR(50)`,
      `ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS name VARCHAR(255)`,
      `ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS category VARCHAR(100) DEFAULT 'General'`,
      `ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS unit VARCHAR(50) NOT NULL DEFAULT 'Units'`,
      `ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0`,
      `ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS cost_price NUMERIC(12, 2) NOT NULL DEFAULT 0`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE inventory_items ALTER COLUMN item_code DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        BEGIN ALTER TABLE inventory_items ALTER COLUMN item_name DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        UPDATE inventory_items SET code = COALESCE(NULLIF(TRIM(code), ''), item_code) WHERE code IS NULL OR TRIM(code) = '';
        UPDATE inventory_items SET item_code = COALESCE(NULLIF(TRIM(item_code), ''), code) WHERE item_code IS NULL OR TRIM(item_code) = '';
        UPDATE inventory_items SET name = COALESCE(NULLIF(TRIM(name), ''), item_name) WHERE name IS NULL OR TRIM(name) = '';
        UPDATE inventory_items SET item_name = COALESCE(NULLIF(TRIM(item_name), ''), name) WHERE item_name IS NULL OR TRIM(item_name) = '';
        UPDATE inventory_items SET category = COALESCE(NULLIF(TRIM(category), ''), category_name, 'General') WHERE category IS NULL OR TRIM(category) = '';
        UPDATE inventory_items SET unit = COALESCE(NULLIF(TRIM(unit), ''), unit_name, 'Units') WHERE unit IS NULL OR TRIM(unit) = '';
        UPDATE inventory_items SET cost_price = COALESCE(NULLIF(cost_price, 0), standard_cost, 0) WHERE cost_price = 0 AND standard_cost <> 0;
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_inventory_items_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.code := COALESCE(NULLIF(TRIM(NEW.code), ''), NEW.item_code);
        NEW.item_code := COALESCE(NULLIF(TRIM(NEW.item_code), ''), NEW.code);
        NEW.name := COALESCE(NULLIF(TRIM(NEW.name), ''), NEW.item_name);
        NEW.item_name := COALESCE(NULLIF(TRIM(NEW.item_name), ''), NEW.name);
        NEW.category := COALESCE(NULLIF(TRIM(NEW.category), ''), NEW.category_name, 'General');
        NEW.category_name := COALESCE(NULLIF(TRIM(NEW.category_name), ''), NEW.category);
        NEW.unit := COALESCE(NULLIF(TRIM(NEW.unit), ''), NEW.unit_name, 'Units');
        NEW.unit_name := COALESCE(NULLIF(TRIM(NEW.unit_name), ''), NEW.unit);
        IF COALESCE(NEW.cost_price, 0) = 0 AND COALESCE(NEW.standard_cost, 0) <> 0 THEN
          NEW.cost_price := NEW.standard_cost;
        ELSIF COALESCE(NEW.standard_cost, 0) = 0 AND COALESCE(NEW.cost_price, 0) <> 0 THEN
          NEW.standard_cost := NEW.cost_price;
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_inventory_items_cols ON inventory_items`,
      `CREATE TRIGGER trg_nexora_sync_inventory_items_cols BEFORE INSERT OR UPDATE ON inventory_items FOR EACH ROW EXECUTE FUNCTION nexora_sync_inventory_items_cols()`,
      `DO $$
      BEGIN
        CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_items_code ON inventory_items(code);
      EXCEPTION WHEN unique_violation THEN
        CREATE INDEX IF NOT EXISTS idx_inventory_items_code_nonuniq ON inventory_items(code);
      END $$`,

      // 3. Procurement (Purchase Requests, Purchase Orders, PO Items) & GRN parity
      `ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS requester_id INT REFERENCES users(id) ON DELETE SET NULL`,
      `ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS requester_name VARCHAR(255)`,
      `ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS department VARCHAR(100)`,
      `ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS request_date VARCHAR(50)`,
      `ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS required_date VARCHAR(50)`,
      `ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS preferred_supplier_id INT REFERENCES suppliers(id) ON DELETE SET NULL`,
      `ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS preferred_supplier_name VARCHAR(255)`,
      `ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS rejection_reason TEXT`,
      `ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS attachment_name VARCHAR(255)`,
      `ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS created_by VARCHAR(255)`,
      `ALTER TABLE purchase_requests ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE purchase_requests ALTER COLUMN item_id DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        BEGIN ALTER TABLE purchase_requests ALTER COLUMN requested_qty DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        UPDATE purchase_requests SET requester_name = COALESCE(NULLIF(TRIM(requester_name), ''), requested_by, 'System') WHERE requester_name IS NULL;
      END $$`,

      `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS pr_id INT REFERENCES purchase_requests(id) ON DELETE SET NULL`,
      `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS supplier_name VARCHAR(255)`,
      `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS warehouse_name VARCHAR(200)`,
      `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS subtotal NUMERIC(14, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(14, 2) NOT NULL DEFAULT 0.00`,
      `CREATE OR REPLACE FUNCTION nexora_sync_po_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.pr_id := COALESCE(NEW.pr_id, NEW.purchase_request_id);
        NEW.purchase_request_id := COALESCE(NEW.purchase_request_id, NEW.pr_id);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_po_cols ON purchase_orders`,
      `CREATE TRIGGER trg_nexora_sync_po_cols BEFORE INSERT OR UPDATE ON purchase_orders FOR EACH ROW EXECUTE FUNCTION nexora_sync_po_cols()`,

      `ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS po_id INT REFERENCES purchase_orders(id) ON DELETE CASCADE`,
      `ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS item_code VARCHAR(100)`,
      `ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS item_name VARCHAR(255)`,
      `ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS uom VARCHAR(50) NOT NULL DEFAULT 'Units'`,
      `ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS ordered_quantity NUMERIC(12, 2)`,
      `ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS received_quantity NUMERIC(12, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS total_price NUMERIC(14, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE purchase_order_items ALTER COLUMN purchase_order_id DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        BEGIN ALTER TABLE purchase_order_items ALTER COLUMN item_id DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        BEGIN ALTER TABLE purchase_order_items ALTER COLUMN ordered_qty DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        UPDATE purchase_order_items SET po_id = COALESCE(po_id, purchase_order_id) WHERE po_id IS NULL;
        UPDATE purchase_order_items SET ordered_quantity = COALESCE(ordered_quantity, ordered_qty) WHERE ordered_quantity IS NULL;
        UPDATE purchase_order_items SET received_quantity = COALESCE(received_quantity, received_qty, 0) WHERE received_quantity = 0 AND received_qty <> 0;
        UPDATE purchase_order_items SET total_price = COALESCE(NULLIF(total_price, 0), line_total, 0) WHERE total_price = 0 AND line_total <> 0;
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_po_items_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.po_id := COALESCE(NEW.po_id, NEW.purchase_order_id);
        NEW.purchase_order_id := COALESCE(NEW.purchase_order_id, NEW.po_id);
        NEW.ordered_quantity := COALESCE(NEW.ordered_quantity, NEW.ordered_qty, 0);
        NEW.ordered_qty := COALESCE(NEW.ordered_qty, NEW.ordered_quantity, 0);
        NEW.received_quantity := COALESCE(NEW.received_quantity, NEW.received_qty, 0);
        NEW.received_qty := COALESCE(NEW.received_qty, NEW.received_quantity, 0);
        NEW.total_price := COALESCE(NEW.total_price, NEW.line_total, 0);
        NEW.line_total := COALESCE(NEW.line_total, NEW.total_price, 0);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_po_items_cols ON purchase_order_items`,
      `CREATE TRIGGER trg_nexora_sync_po_items_cols BEFORE INSERT OR UPDATE ON purchase_order_items FOR EACH ROW EXECUTE FUNCTION nexora_sync_po_items_cols()`,

      `ALTER TABLE goods_receipt_notes ADD COLUMN IF NOT EXISTS po_id INT REFERENCES purchase_orders(id) ON DELETE SET NULL`,
      `ALTER TABLE goods_receipt_notes ADD COLUMN IF NOT EXISTS po_number VARCHAR(100)`,
      `ALTER TABLE goods_receipt_notes ADD COLUMN IF NOT EXISTS supplier_name VARCHAR(255)`,
      `ALTER TABLE goods_receipt_notes ADD COLUMN IF NOT EXISTS warehouse_name VARCHAR(200) NOT NULL DEFAULT 'Main Warehouse'`,
      `ALTER TABLE goods_receipt_notes ADD COLUMN IF NOT EXISTS receipt_date DATE NOT NULL DEFAULT CURRENT_DATE`,
      `ALTER TABLE goods_receipt_notes ADD COLUMN IF NOT EXISTS delivery_challan_no VARCHAR(120)`,
      `ALTER TABLE goods_receipt_notes ADD COLUMN IF NOT EXISTS vehicle_no VARCHAR(60)`,
      `ALTER TABLE goods_receipt_notes ADD COLUMN IF NOT EXISTS stock_posted BOOLEAN NOT NULL DEFAULT FALSE`,
      `ALTER TABLE goods_receipt_notes ADD COLUMN IF NOT EXISTS stock_posted_at TIMESTAMPTZ`,
      `CREATE OR REPLACE FUNCTION nexora_sync_grn_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.po_id := COALESCE(NEW.po_id, NEW.purchase_order_id);
        NEW.purchase_order_id := COALESCE(NEW.purchase_order_id, NEW.po_id);
        NEW.receipt_date := COALESCE(NEW.receipt_date, NEW.received_date, CURRENT_DATE);
        NEW.received_date := COALESCE(NEW.received_date, NEW.receipt_date, CURRENT_DATE);
        NEW.vehicle_no := COALESCE(NEW.vehicle_no, NEW.vehicle_number);
        NEW.vehicle_number := COALESCE(NEW.vehicle_number, NEW.vehicle_no);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_grn_cols ON goods_receipt_notes`,
      `CREATE TRIGGER trg_nexora_sync_grn_cols BEFORE INSERT OR UPDATE ON goods_receipt_notes FOR EACH ROW EXECUTE FUNCTION nexora_sync_grn_cols()`,

      `ALTER TABLE grn_items ADD COLUMN IF NOT EXISTS item_code VARCHAR(100)`,
      `ALTER TABLE grn_items ADD COLUMN IF NOT EXISTS item_name VARCHAR(255)`,
      `ALTER TABLE grn_items ADD COLUMN IF NOT EXISTS uom VARCHAR(50) NOT NULL DEFAULT 'Units'`,
      `ALTER TABLE grn_items ADD COLUMN IF NOT EXISTS expected_quantity NUMERIC(12, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE grn_items ADD COLUMN IF NOT EXISTS received_quantity NUMERIC(12, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE grn_items ADD COLUMN IF NOT EXISTS accepted_quantity NUMERIC(12, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE grn_items ADD COLUMN IF NOT EXISTS rejected_quantity NUMERIC(12, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE grn_items ADD COLUMN IF NOT EXISTS unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE grn_items ADD COLUMN IF NOT EXISTS location_code VARCHAR(80)`,
      `ALTER TABLE grn_items ADD COLUMN IF NOT EXISTS qc_status VARCHAR(40) NOT NULL DEFAULT 'pending'`,
      `ALTER TABLE grn_items ADD COLUMN IF NOT EXISTS remarks TEXT`,
      `ALTER TABLE grn_items ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE grn_items ALTER COLUMN item_id DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        BEGIN ALTER TABLE grn_items ALTER COLUMN received_qty DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_grn_items_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.expected_quantity := COALESCE(NEW.expected_quantity, NEW.expected_qty, 0);
        NEW.expected_qty := COALESCE(NEW.expected_qty, NEW.expected_quantity, 0);
        NEW.received_quantity := COALESCE(NEW.received_quantity, NEW.received_qty, 0);
        NEW.received_qty := COALESCE(NEW.received_qty, NEW.received_quantity, 0);
        NEW.accepted_quantity := COALESCE(NEW.accepted_quantity, NEW.accepted_qty, 0);
        NEW.accepted_qty := COALESCE(NEW.accepted_qty, NEW.accepted_quantity, 0);
        NEW.rejected_quantity := COALESCE(NEW.rejected_quantity, NEW.rejected_qty, 0);
        NEW.rejected_qty := COALESCE(NEW.rejected_qty, NEW.rejected_quantity, 0);
        NEW.unit_price := COALESCE(NEW.unit_price, NEW.unit_cost, 0);
        NEW.unit_cost := COALESCE(NEW.unit_cost, NEW.unit_price, 0);
        NEW.remarks := COALESCE(NEW.remarks, NEW.notes);
        NEW.notes := COALESCE(NEW.notes, NEW.remarks);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_grn_items_cols ON grn_items`,
      `CREATE TRIGGER trg_nexora_sync_grn_items_cols BEFORE INSERT OR UPDATE ON grn_items FOR EACH ROW EXECUTE FUNCTION nexora_sync_grn_items_cols()`,

      `ALTER TABLE grn_quality_checks ADD COLUMN IF NOT EXISTS inspection_date TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `ALTER TABLE grn_quality_checks ADD COLUMN IF NOT EXISTS parameter_name VARCHAR(150)`,
      `ALTER TABLE grn_quality_checks ADD COLUMN IF NOT EXISTS expected_spec VARCHAR(255)`,
      `ALTER TABLE grn_quality_checks ADD COLUMN IF NOT EXISTS observed_value VARCHAR(255)`,
      `ALTER TABLE grn_quality_checks ADD COLUMN IF NOT EXISTS sample_size INT NOT NULL DEFAULT 1`,
      `ALTER TABLE grn_quality_checks ADD COLUMN IF NOT EXISTS remarks TEXT`,
      `ALTER TABLE grn_quality_checks ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE grn_quality_checks ALTER COLUMN inspected_qty DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        BEGIN ALTER TABLE grn_quality_checks ALTER COLUMN passed_qty SET DEFAULT 0; EXCEPTION WHEN OTHERS THEN NULL; END;
        UPDATE grn_quality_checks SET created_at = COALESCE(created_at, checked_at, NOW()) WHERE created_at IS NULL;
      END $$`,

      // 4. Products, Components, BOM, Work Orders, Progress Logs, Teams, Readiness parity
      `ALTER TABLE products ADD COLUMN IF NOT EXISTS name VARCHAR(255)`,
      `ALTER TABLE products ADD COLUMN IF NOT EXISTS uom VARCHAR(50) NOT NULL DEFAULT 'PCS'`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE products ALTER COLUMN product_name DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        UPDATE products SET name = COALESCE(NULLIF(TRIM(name), ''), product_name) WHERE name IS NULL OR TRIM(name) = '';
        UPDATE products SET product_name = COALESCE(NULLIF(TRIM(product_name), ''), name) WHERE product_name IS NULL OR TRIM(product_name) = '';
        UPDATE products SET uom = COALESCE(NULLIF(TRIM(uom), ''), unit_name, 'PCS') WHERE uom IS NULL OR TRIM(uom) = '';
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_products_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.name := COALESCE(NULLIF(TRIM(NEW.name), ''), NEW.product_name);
        NEW.product_name := COALESCE(NULLIF(TRIM(NEW.product_name), ''), NEW.name);
        NEW.uom := COALESCE(NULLIF(TRIM(NEW.uom), ''), NEW.unit_name, 'PCS');
        NEW.unit_name := COALESCE(NULLIF(TRIM(NEW.unit_name), ''), NEW.uom);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_products_cols ON products`,
      `CREATE TRIGGER trg_nexora_sync_products_cols BEFORE INSERT OR UPDATE ON products FOR EACH ROW EXECUTE FUNCTION nexora_sync_products_cols()`,

      `ALTER TABLE product_components ADD COLUMN IF NOT EXISTS product_id INT REFERENCES products(id) ON DELETE CASCADE`,
      `ALTER TABLE product_components ADD COLUMN IF NOT EXISTS component_type VARCHAR(50) NOT NULL DEFAULT 'raw_material'`,
      `ALTER TABLE product_components ADD COLUMN IF NOT EXISTS uom VARCHAR(50) NOT NULL DEFAULT 'PCS'`,
      `ALTER TABLE product_components ADD COLUMN IF NOT EXISTS quantity_per_unit NUMERIC(12, 4) NOT NULL DEFAULT 1`,
      `ALTER TABLE product_components ADD COLUMN IF NOT EXISTS scrap_percent NUMERIC(5, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE product_components ADD COLUMN IF NOT EXISTS notes TEXT`,

      `ALTER TABLE bom_headers ADD COLUMN IF NOT EXISTS status VARCHAR(40) NOT NULL DEFAULT 'active'`,
      `ALTER TABLE bom_headers ADD COLUMN IF NOT EXISTS effective_date DATE NOT NULL DEFAULT CURRENT_DATE`,
      `ALTER TABLE bom_headers ADD COLUMN IF NOT EXISTS batch_size NUMERIC(12, 2) NOT NULL DEFAULT 1`,
      `ALTER TABLE bom_headers ADD COLUMN IF NOT EXISTS total_material_cost NUMERIC(14, 2) NOT NULL DEFAULT 0.00`,

      `ALTER TABLE bom_items ADD COLUMN IF NOT EXISTS item_code VARCHAR(80)`,
      `ALTER TABLE bom_items ADD COLUMN IF NOT EXISTS item_name VARCHAR(255)`,
      `ALTER TABLE bom_items ADD COLUMN IF NOT EXISTS item_type VARCHAR(50) NOT NULL DEFAULT 'raw_material'`,
      `ALTER TABLE bom_items ADD COLUMN IF NOT EXISTS quantity NUMERIC(12, 4) NOT NULL DEFAULT 1`,
      `ALTER TABLE bom_items ADD COLUMN IF NOT EXISTS uom VARCHAR(50) NOT NULL DEFAULT 'PCS'`,
      `ALTER TABLE bom_items ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(12, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE bom_items ADD COLUMN IF NOT EXISTS line_cost NUMERIC(14, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE bom_items ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE bom_items ALTER COLUMN quantity_per_unit DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_bom_items_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.quantity := COALESCE(NEW.quantity, NEW.quantity_per_unit, 1);
        NEW.quantity_per_unit := COALESCE(NEW.quantity_per_unit, NEW.quantity, 1);
        NEW.uom := COALESCE(NULLIF(TRIM(NEW.uom), ''), NEW.unit_name, 'PCS');
        NEW.unit_name := COALESCE(NULLIF(TRIM(NEW.unit_name), ''), NEW.uom);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_bom_items_cols ON bom_items`,
      `CREATE TRIGGER trg_nexora_sync_bom_items_cols BEFORE INSERT OR UPDATE ON bom_items FOR EACH ROW EXECUTE FUNCTION nexora_sync_bom_items_cols()`,

      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS wo_number VARCHAR(100)`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS product_code VARCHAR(80)`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS product_name VARCHAR(255)`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS warehouse_name VARCHAR(200)`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS planned_quantity NUMERIC(12, 2)`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS produced_quantity NUMERIC(12, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS scrap_quantity NUMERIC(12, 2) NOT NULL DEFAULT 0.00`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS unit_of_measure VARCHAR(50) NOT NULL DEFAULT 'PCS'`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS planned_start_date DATE`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS planned_end_date DATE`,
      `ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS supervisor_name VARCHAR(150)`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE work_orders ALTER COLUMN work_order_number DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        BEGIN ALTER TABLE work_orders ALTER COLUMN planned_qty DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        UPDATE work_orders SET wo_number = COALESCE(NULLIF(TRIM(wo_number), ''), work_order_number) WHERE wo_number IS NULL OR TRIM(wo_number) = '';
        UPDATE work_orders SET work_order_number = COALESCE(NULLIF(TRIM(work_order_number), ''), wo_number) WHERE work_order_number IS NULL OR TRIM(work_order_number) = '';
        UPDATE work_orders SET planned_quantity = COALESCE(planned_quantity, planned_qty) WHERE planned_quantity IS NULL;
        UPDATE work_orders SET produced_quantity = COALESCE(NULLIF(produced_quantity, 0), completed_qty, 0) WHERE produced_quantity = 0 AND completed_qty <> 0;
        UPDATE work_orders SET scrap_quantity = COALESCE(NULLIF(scrap_quantity, 0), rejected_qty, 0) WHERE scrap_quantity = 0 AND rejected_qty <> 0;
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_work_orders_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.wo_number := COALESCE(NULLIF(TRIM(NEW.wo_number), ''), NEW.work_order_number);
        NEW.work_order_number := COALESCE(NULLIF(TRIM(NEW.work_order_number), ''), NEW.wo_number);
        NEW.planned_quantity := COALESCE(NEW.planned_quantity, NEW.planned_qty, 0);
        NEW.planned_qty := COALESCE(NEW.planned_qty, NEW.planned_quantity, 0);
        NEW.produced_quantity := COALESCE(NEW.produced_quantity, NEW.completed_qty, 0);
        NEW.completed_qty := COALESCE(NEW.completed_qty, NEW.produced_quantity, 0);
        NEW.scrap_quantity := COALESCE(NEW.scrap_quantity, NEW.rejected_qty, 0);
        NEW.rejected_qty := COALESCE(NEW.rejected_qty, NEW.scrap_quantity, 0);
        NEW.planned_start_date := COALESCE(NEW.planned_start_date, NEW.scheduled_start_date);
        NEW.scheduled_start_date := COALESCE(NEW.scheduled_start_date, NEW.planned_start_date);
        NEW.planned_end_date := COALESCE(NEW.planned_end_date, NEW.scheduled_end_date);
        NEW.scheduled_end_date := COALESCE(NEW.scheduled_end_date, NEW.planned_end_date);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_work_orders_cols ON work_orders`,
      `CREATE TRIGGER trg_nexora_sync_work_orders_cols BEFORE INSERT OR UPDATE ON work_orders FOR EACH ROW EXECUTE FUNCTION nexora_sync_work_orders_cols()`,

      `ALTER TABLE production_progress_logs ADD COLUMN IF NOT EXISTS operation_id INT REFERENCES work_order_operations(id) ON DELETE SET NULL`,
      `ALTER TABLE production_progress_logs ADD COLUMN IF NOT EXISTS log_date DATE NOT NULL DEFAULT CURRENT_DATE`,
      `ALTER TABLE production_progress_logs ADD COLUMN IF NOT EXISTS shift VARCHAR(40) DEFAULT 'Day'`,
      `ALTER TABLE production_progress_logs ADD COLUMN IF NOT EXISTS operator_name VARCHAR(150)`,
      `ALTER TABLE production_progress_logs ADD COLUMN IF NOT EXISTS quantity_produced NUMERIC(12, 2) NOT NULL DEFAULT 0`,
      `ALTER TABLE production_progress_logs ADD COLUMN IF NOT EXISTS quantity_scrapped NUMERIC(12, 2) NOT NULL DEFAULT 0`,
      `ALTER TABLE production_progress_logs ADD COLUMN IF NOT EXISTS downtime_minutes INT NOT NULL DEFAULT 0`,
      `ALTER TABLE production_progress_logs ADD COLUMN IF NOT EXISTS status_after VARCHAR(40)`,
      `ALTER TABLE production_progress_logs ADD COLUMN IF NOT EXISTS remarks TEXT`,
      `ALTER TABLE production_progress_logs ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE production_progress_logs ALTER COLUMN stage_name DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        UPDATE production_progress_logs SET created_at = COALESCE(created_at, logged_at, NOW()) WHERE created_at IS NULL;
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_prod_progress_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.quantity_produced := COALESCE(NEW.quantity_produced, NEW.produced_qty, 0);
        NEW.produced_qty := COALESCE(NEW.produced_qty, NEW.quantity_produced, 0);
        NEW.quantity_scrapped := COALESCE(NEW.quantity_scrapped, NEW.rejected_qty, 0);
        NEW.rejected_qty := COALESCE(NEW.rejected_qty, NEW.quantity_scrapped, 0);
        NEW.remarks := COALESCE(NEW.remarks, NEW.notes);
        NEW.notes := COALESCE(NEW.notes, NEW.remarks);
        NEW.created_at := COALESCE(NEW.created_at, NEW.logged_at, NOW());
        NEW.logged_at := COALESCE(NEW.logged_at, NEW.created_at, NOW());
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_prod_progress_cols ON production_progress_logs`,
      `CREATE TRIGGER trg_nexora_sync_prod_progress_cols BEFORE INSERT OR UPDATE ON production_progress_logs FOR EACH ROW EXECUTE FUNCTION nexora_sync_prod_progress_cols()`,

      `ALTER TABLE production_teams ADD COLUMN IF NOT EXISTS member_count INT NOT NULL DEFAULT 1`,
      `ALTER TABLE production_teams ADD COLUMN IF NOT EXISTS status VARCHAR(32) NOT NULL DEFAULT 'active'`,

      `ALTER TABLE product_readiness_tracking ADD COLUMN IF NOT EXISTS team_name VARCHAR(150)`,
      `ALTER TABLE product_readiness_tracking ADD COLUMN IF NOT EXISTS target_units NUMERIC(12, 2) NOT NULL DEFAULT 0`,
      `ALTER TABLE product_readiness_tracking ADD COLUMN IF NOT EXISTS completed_units NUMERIC(12, 2) NOT NULL DEFAULT 0`,
      `ALTER TABLE product_readiness_tracking ADD COLUMN IF NOT EXISTS readiness_percent NUMERIC(5, 2) NOT NULL DEFAULT 0`,
      `ALTER TABLE product_readiness_tracking ADD COLUMN IF NOT EXISTS blocker_notes TEXT`,
      `ALTER TABLE product_readiness_tracking ADD COLUMN IF NOT EXISTS last_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE product_readiness_tracking ALTER COLUMN team_id DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        UPDATE product_readiness_tracking SET last_updated_at = COALESCE(last_updated_at, updated_at, NOW()) WHERE last_updated_at IS NULL;
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_readiness_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.target_units := COALESCE(NEW.target_units, NEW.target_qty, 0);
        NEW.target_qty := COALESCE(NEW.target_qty, NEW.target_units, 0);
        NEW.completed_units := COALESCE(NEW.completed_units, NEW.completed_qty, 0);
        NEW.completed_qty := COALESCE(NEW.completed_qty, NEW.completed_units, 0);
        NEW.readiness_percent := COALESCE(NEW.readiness_percent, NEW.completion_percent, 0);
        NEW.completion_percent := COALESCE(NEW.completion_percent, NEW.readiness_percent, 0);
        NEW.blocker_notes := COALESCE(NEW.blocker_notes, NEW.notes);
        NEW.notes := COALESCE(NEW.notes, NEW.blocker_notes);
        NEW.last_updated_at := COALESCE(NEW.last_updated_at, NEW.updated_at, NOW());
        NEW.updated_at := COALESCE(NEW.updated_at, NEW.last_updated_at, NOW());
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_readiness_cols ON product_readiness_tracking`,
      `CREATE TRIGGER trg_nexora_sync_readiness_cols BEFORE INSERT OR UPDATE ON product_readiness_tracking FOR EACH ROW EXECUTE FUNCTION nexora_sync_readiness_cols()`,

      // 5. Overtime Policies, Records, Audit History, Performance Snapshots, Policy History & Notifications parity
      `ALTER TABLE overtime_policies ADD COLUMN IF NOT EXISTS policy_code VARCHAR(60) UNIQUE`,
      `ALTER TABLE overtime_policies ADD COLUMN IF NOT EXISTS description TEXT DEFAULT ''`,
      `ALTER TABLE overtime_policies ADD COLUMN IF NOT EXISTS require_pre_approval BOOLEAN NOT NULL DEFAULT TRUE`,
      `ALTER TABLE overtime_policies ADD COLUMN IF NOT EXISTS min_overtime_minutes INT NOT NULL DEFAULT 0`,
      `ALTER TABLE overtime_policies ADD COLUMN IF NOT EXISTS max_daily_overtime_minutes INT`,
      `ALTER TABLE overtime_policies ADD COLUMN IF NOT EXISTS max_weekly_overtime_minutes INT`,
      `ALTER TABLE overtime_policies ADD COLUMN IF NOT EXISTS default_incentive_multiplier NUMERIC(6, 2)`,
      `ALTER TABLE overtime_policies ADD COLUMN IF NOT EXISTS include_in_normal_score BOOLEAN NOT NULL DEFAULT FALSE`,
      `CREATE OR REPLACE FUNCTION nexora_jsonb_to_int_array(val JSONB) RETURNS INT[] AS $$
        SELECT COALESCE(
          ARRAY(
            SELECT (elem #>> '{}')::INT
            FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(val) = 'array' THEN val ELSE '[]'::jsonb END
            ) AS elem
            WHERE (elem #>> '{}') ~ '^[0-9]+$'
          ),
          ARRAY[]::INT[]
        );
      $$ LANGUAGE sql IMMUTABLE`,
      `DO $$
      DECLARE
        col_type TEXT;
      BEGIN
        SELECT data_type INTO col_type
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'overtime_policies' AND column_name = 'eligible_department_ids';
        IF col_type IS NOT NULL AND UPPER(col_type) <> 'ARRAY' THEN
          ALTER TABLE overtime_policies ALTER COLUMN eligible_department_ids DROP DEFAULT;
          ALTER TABLE overtime_policies
            ALTER COLUMN eligible_department_ids TYPE INT[]
            USING nexora_jsonb_to_int_array(eligible_department_ids::jsonb);
          ALTER TABLE overtime_policies ALTER COLUMN eligible_department_ids SET DEFAULT ARRAY[]::INT[];
          ALTER TABLE overtime_policies ALTER COLUMN eligible_department_ids SET NOT NULL;
        END IF;
      END $$`,

      `ALTER TABLE employee_overtime_records ADD COLUMN IF NOT EXISTS policy_id INT REFERENCES overtime_policies(id) ON DELETE SET NULL`,
      `ALTER TABLE employee_overtime_records ADD COLUMN IF NOT EXISTS product_id INT REFERENCES products(id) ON DELETE SET NULL`,
      `ALTER TABLE employee_overtime_records ADD COLUMN IF NOT EXISTS overtime_date DATE`,
      `ALTER TABLE employee_overtime_records ADD COLUMN IF NOT EXISTS timing_category VARCHAR(30) DEFAULT 'after_shift'`,
      `ALTER TABLE employee_overtime_records ADD COLUMN IF NOT EXISTS overtime_downtime_minutes NUMERIC(10, 2) NOT NULL DEFAULT 0`,
      `ALTER TABLE employee_overtime_records ADD COLUMN IF NOT EXISTS incentive_multiplier NUMERIC(6, 2)`,
      `ALTER TABLE employee_overtime_records ADD COLUMN IF NOT EXISTS decision_notes TEXT DEFAULT ''`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE employee_overtime_records ALTER COLUMN work_date DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        BEGIN ALTER TABLE employee_overtime_records ALTER COLUMN actual_minutes DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        UPDATE employee_overtime_records SET overtime_date = COALESCE(overtime_date, work_date) WHERE overtime_date IS NULL;
        UPDATE employee_overtime_records SET timing_category = COALESCE(NULLIF(TRIM(timing_category), ''), overtime_window, 'after_shift') WHERE timing_category IS NULL OR TRIM(timing_category) = '';
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_overtime_records_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.overtime_date := COALESCE(NEW.overtime_date, NEW.work_date, CURRENT_DATE);
        NEW.work_date := COALESCE(NEW.work_date, NEW.overtime_date, CURRENT_DATE);
        NEW.timing_category := COALESCE(NULLIF(TRIM(NEW.timing_category), ''), NEW.overtime_window, 'after_shift');
        NEW.overtime_window := COALESCE(NULLIF(TRIM(NEW.overtime_window), ''), NEW.timing_category, 'after_shift');
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_overtime_records_cols ON employee_overtime_records`,
      `CREATE TRIGGER trg_nexora_sync_overtime_records_cols BEFORE INSERT OR UPDATE ON employee_overtime_records FOR EACH ROW EXECUTE FUNCTION nexora_sync_overtime_records_cols()`,

      `ALTER TABLE overtime_audit_history ADD COLUMN IF NOT EXISTS overtime_record_id BIGINT REFERENCES employee_overtime_records(id) ON DELETE CASCADE`,
      `ALTER TABLE overtime_audit_history ADD COLUMN IF NOT EXISTS overtime_code VARCHAR(60)`,
      `ALTER TABLE overtime_audit_history ADD COLUMN IF NOT EXISTS previous_status VARCHAR(30)`,
      `ALTER TABLE overtime_audit_history ADD COLUMN IF NOT EXISTS new_status VARCHAR(30)`,
      `ALTER TABLE overtime_audit_history ADD COLUMN IF NOT EXISTS performed_by VARCHAR(255)`,
      `DO $$
      BEGIN
        BEGIN ALTER TABLE overtime_audit_history ALTER COLUMN overtime_id DROP NOT NULL; EXCEPTION WHEN OTHERS THEN NULL; END;
        UPDATE overtime_audit_history SET overtime_record_id = COALESCE(overtime_record_id, overtime_id) WHERE overtime_record_id IS NULL;
        UPDATE overtime_audit_history SET overtime_id = COALESCE(overtime_id, overtime_record_id) WHERE overtime_id IS NULL;
      END $$`,
      `CREATE OR REPLACE FUNCTION nexora_sync_overtime_audit_cols() RETURNS TRIGGER AS $$
      BEGIN
        NEW.overtime_record_id := COALESCE(NEW.overtime_record_id, NEW.overtime_id);
        NEW.overtime_id := COALESCE(NEW.overtime_id, NEW.overtime_record_id);
        NEW.previous_status := COALESCE(NEW.previous_status, NEW.from_status);
        NEW.from_status := COALESCE(NEW.from_status, NEW.previous_status);
        NEW.new_status := COALESCE(NEW.new_status, NEW.to_status);
        NEW.to_status := COALESCE(NEW.to_status, NEW.new_status);
        NEW.performed_by := COALESCE(NEW.performed_by, NEW.changed_by);
        NEW.changed_by := COALESCE(NEW.changed_by, NEW.performed_by);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_nexora_sync_overtime_audit_cols ON overtime_audit_history`,
      `CREATE TRIGGER trg_nexora_sync_overtime_audit_cols BEFORE INSERT OR UPDATE ON overtime_audit_history FOR EACH ROW EXECUTE FUNCTION nexora_sync_overtime_audit_cols()`,

      `ALTER TABLE employee_performance_snapshots ADD COLUMN IF NOT EXISTS rejected_qty NUMERIC(14, 4) NOT NULL DEFAULT 0`,
      `ALTER TABLE employee_performance_snapshots ADD COLUMN IF NOT EXISTS rework_qty NUMERIC(14, 4) NOT NULL DEFAULT 0`,
      `ALTER TABLE employee_performance_snapshots ADD COLUMN IF NOT EXISTS effective_quality_score NUMERIC(8, 2)`,
      `ALTER TABLE employee_performance_snapshots ADD COLUMN IF NOT EXISTS eligible_working_days INT NOT NULL DEFAULT 0`,
      `ALTER TABLE employee_performance_snapshots ADD COLUMN IF NOT EXISTS snapshot_payload JSONB NOT NULL DEFAULT '{}'::jsonb`,

      `ALTER TABLE performance_scoring_policy_history ADD COLUMN IF NOT EXISTS changed_by VARCHAR(255)`,
      `ALTER TABLE performance_scoring_policy_history ADD COLUMN IF NOT EXISTS change_reason TEXT DEFAULT ''`,

      `ALTER TABLE dashboard_notifications ADD COLUMN IF NOT EXISTS metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb`,
      `ALTER TABLE dashboard_notifications ADD COLUMN IF NOT EXISTS is_read BOOLEAN NOT NULL DEFAULT FALSE`,
      `DO $$
      DECLARE
        con_name TEXT;
      BEGIN
        FOR con_name IN
          SELECT c.conname
          FROM pg_constraint c
          WHERE c.conrelid = 'dashboard_notifications'::regclass
            AND c.contype = 'c'
            AND pg_get_constraintdef(c.oid) ILIKE '%severity%'
        LOOP
          EXECUTE format('ALTER TABLE dashboard_notifications DROP CONSTRAINT %I', con_name);
        END LOOP;
        ALTER TABLE dashboard_notifications
          ADD CONSTRAINT chk_dash_notif_severity_v2
          CHECK (severity IN ('info', 'success', 'warning', 'critical'));
      END $$`,

      // 6. Safely drop redundant duplicate non-constraint unique/regular indexes when a constraint-backed index already covers the same columns
      `-- cleanup-redundant-index: uq_roles_id
       -- cleanup-redundant-index: uq_roles_code
       -- cleanup-redundant-index: uq_permissions_id
       -- cleanup-redundant-index: uq_permissions_code
       -- cleanup-redundant-index: uq_role_permissions_id
       -- cleanup-redundant-index: uq_role_permissions_role_id_perm_id
       -- cleanup-redundant-index: uq_system_settings_setting_key
       -- cleanup-redundant-index: idx_mfg_holidays_date
       -- cleanup-redundant-index: idx_password_reset_tokens_token_hash
       DO $$
      DECLARE
        rec RECORD;
        other_cnt INT;
        target_spec TEXT;
      BEGIN
        FOR rec IN
          SELECT t.tbl, t.idx
          FROM (VALUES
            ('roles', 'uq_roles_id'),
            ('roles', 'uq_roles_code'),
            ('permissions', 'uq_permissions_id'),
            ('permissions', 'uq_permissions_code'),
            ('role_permissions', 'uq_role_permissions_id'),
            ('role_permissions', 'uq_role_permissions_role_id_perm_id'),
            ('system_settings', 'uq_system_settings_setting_key'),
            ('manufacturing_holidays', 'idx_mfg_holidays_date'),
            ('password_reset_tokens', 'idx_password_reset_tokens_token_hash')
          ) AS t(tbl, idx)
        LOOP
          SELECT regexp_replace(indexdef, '^CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+"?[^"\\s]+"?\\s+ON\\s+', '', 'i')
          INTO target_spec
          FROM pg_indexes
          WHERE schemaname = 'public' AND tablename = rec.tbl AND indexname = rec.idx
          LIMIT 1;

          IF target_spec IS NOT NULL THEN
            SELECT COUNT(*)::int INTO other_cnt
            FROM pg_indexes
            WHERE schemaname = 'public'
              AND tablename = rec.tbl
              AND indexname <> rec.idx
              AND regexp_replace(indexdef, '^CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+"?[^"\\s]+"?\\s+ON\\s+', '', 'i') = target_spec;

            IF other_cnt > 0 THEN
              EXECUTE format('DROP INDEX IF EXISTS public.%I', rec.idx);
            END IF;
          END IF;
        END LOOP;
      END $$`,
    ],
  },
  {
    version: '016_rbac_menus_actions_and_audit',
    name: 'RBAC Menus, Actions & Audit History',
    description:
      'Allow unassigned users (nullable/empty role), provision rbac_menus, role_menus, and rbac_permission_audit_logs tables cleanly without auto-creating roles or permissions.',
    statements: [
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'role'
        ) THEN
          ALTER TABLE users ALTER COLUMN role DROP NOT NULL;
          ALTER TABLE users ALTER COLUMN role SET DEFAULT '';
        END IF;
      END $$`,

      `CREATE TABLE IF NOT EXISTS rbac_menus (
        id SERIAL PRIMARY KEY,
        menu_key VARCHAR(120) UNIQUE NOT NULL,
        parent_key VARCHAR(120),
        section_key VARCHAR(80),
        level INT NOT NULL DEFAULT 1,
        label VARCHAR(160) NOT NULL,
        route VARCHAR(255) NOT NULL,
        icon VARCHAR(80),
        display_order INT NOT NULL DEFAULT 0,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_rbac_menus_parent_key ON rbac_menus (parent_key)`,
      `CREATE INDEX IF NOT EXISTS idx_rbac_menus_section_key ON rbac_menus (section_key)`,

      `CREATE TABLE IF NOT EXISTS role_menus (
        id SERIAL PRIMARY KEY,
        role_id INT REFERENCES roles(id) ON DELETE CASCADE,
        role_code VARCHAR(80) NOT NULL,
        menu_key VARCHAR(120) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (role_code, menu_key)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_role_menus_role_id ON role_menus (role_id)`,
      `CREATE INDEX IF NOT EXISTS idx_role_menus_menu_key ON role_menus (menu_key)`,

      `CREATE TABLE IF NOT EXISTS rbac_permission_audit_logs (
        id BIGSERIAL PRIMARY KEY,
        actor_user_id INT,
        actor_email VARCHAR(255) NOT NULL,
        target_type VARCHAR(40) NOT NULL,
        target_id INT,
        target_code VARCHAR(120),
        action VARCHAR(80) NOT NULL,
        previous_state JSONB,
        new_state JSONB,
        ip_address VARCHAR(64),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_rbac_perm_audit_target ON rbac_permission_audit_logs (target_type, target_code, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_rbac_perm_audit_created ON rbac_permission_audit_logs (created_at DESC)`,
    ],
  },
  {
    version: '017_user_activation_dynamic_access_and_scopes',
    name: 'User Activation Lifecycle & Dynamic Per-User Access Control',
    description:
      'Add account_status, activated_at, and activation_email_sent_at columns to users (safely backfilling existing accounts), add optional role metadata columns, and provision user_permissions, user_menus, and user_data_scopes for granular per-user access and scoping without altering existing roles or data.',
    statements: [
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'users'
        ) THEN
          ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status VARCHAR(32) NOT NULL DEFAULT 'active';
          ALTER TABLE users ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ;
          ALTER TABLE users ADD COLUMN IF NOT EXISTS activation_email_sent_at TIMESTAMPTZ;

          UPDATE users
          SET account_status = CASE
            WHEN COALESCE(is_locked, FALSE) = TRUE THEN 'locked'
            WHEN COALESCE(is_active, TRUE) = FALSE AND COALESCE(is_verified, FALSE) = FALSE THEN 'pending_activation'
            WHEN COALESCE(is_active, TRUE) = FALSE THEN 'disabled'
            WHEN COALESCE(is_verified, FALSE) = FALSE THEN 'pending_activation'
            ELSE 'active'
          END,
          activated_at = COALESCE(
            activated_at,
            CASE WHEN COALESCE(is_verified, FALSE) = TRUE AND COALESCE(is_active, TRUE) = TRUE THEN COALESCE(updated_at, created_at, NOW()) ELSE NULL END
          )
          WHERE activated_at IS NULL OR account_status = 'active';
        END IF;
      END $$`,
      `CREATE INDEX IF NOT EXISTS idx_users_account_status ON users (account_status)`,

      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'roles'
        ) THEN
          ALTER TABLE roles ADD COLUMN IF NOT EXISTS department VARCHAR(120);
          ALTER TABLE roles ADD COLUMN IF NOT EXISTS role_type VARCHAR(80);
          ALTER TABLE roles ADD COLUMN IF NOT EXISTS reports_to VARCHAR(120);
          ALTER TABLE roles ADD COLUMN IF NOT EXISTS work_scope TEXT;
        END IF;
      END $$`,

      `CREATE TABLE IF NOT EXISTS user_permissions (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        permission_code VARCHAR(120) NOT NULL,
        effect VARCHAR(10) NOT NULL CHECK (effect IN ('allow', 'deny')),
        granted_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, permission_code)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_user_permissions_user_id ON user_permissions (user_id)`,
      `CREATE INDEX IF NOT EXISTS idx_user_permissions_code ON user_permissions (permission_code)`,

      `CREATE TABLE IF NOT EXISTS user_menus (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        menu_key VARCHAR(120) NOT NULL,
        effect VARCHAR(10) NOT NULL CHECK (effect IN ('allow', 'deny')),
        granted_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, menu_key)
      )`,
      `CREATE INDEX IF NOT EXISTS idx_user_menus_user_id ON user_menus (user_id)`,
      `CREATE INDEX IF NOT EXISTS idx_user_menus_key ON user_menus (menu_key)`,

      `CREATE TABLE IF NOT EXISTS user_data_scopes (
        user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        scope_mode VARCHAR(24) NOT NULL DEFAULT 'department' CHECK (scope_mode IN ('company', 'department', 'team', 'line', 'employees', 'self')),
        department_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        department_names JSONB NOT NULL DEFAULT '[]'::jsonb,
        team_names JSONB NOT NULL DEFAULT '[]'::jsonb,
        line_names JSONB NOT NULL DEFAULT '[]'::jsonb,
        employee_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        operation_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_by INT REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_user_data_scopes_mode ON user_data_scopes (scope_mode)`,
    ],
  },
  {
    version: '018_department_contact_details_and_auto_codes',
    name: 'Department Contact Details & Automatic Code Backfill',
    description:
      'Add email and mobile_no columns to departments, safely backfill missing department codes as DPT-0 + id without overwriting existing codes, and align departments_id_seq with the highest existing id.',
    statements: [
      `DO $$
      DECLARE
        seq_name TEXT;
        cur_last BIGINT := 0;
        cur_called BOOLEAN := FALSE;
        max_id BIGINT := 0;
        effective_cur BIGINT := 0;
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'departments'
        ) THEN
          ALTER TABLE departments ADD COLUMN IF NOT EXISTS email VARCHAR(255) NOT NULL DEFAULT '';
          ALTER TABLE departments ADD COLUMN IF NOT EXISTS mobile_no VARCHAR(30) NOT NULL DEFAULT '';

          UPDATE departments d
          SET code = 'DPT-0' || d.id::text,
              updated_at = NOW()
          WHERE (d.code IS NULL OR TRIM(d.code) = '')
            AND NOT EXISTS (
              SELECT 1 FROM departments d2
              WHERE d2.id <> d.id
                AND UPPER(TRIM(d2.code)) = UPPER('DPT-0' || d.id::text)
            );

          seq_name := pg_get_serial_sequence('public.departments', 'id');
          IF seq_name IS NOT NULL THEN
            SELECT COALESCE(MAX(id), 0) INTO max_id FROM departments;
            EXECUTE format('SELECT last_value, is_called FROM %s', seq_name) INTO cur_last, cur_called;
            effective_cur := CASE WHEN cur_called THEN cur_last ELSE GREATEST(cur_last - 1, 0) END;
            -- Advance sequence forward only; never rewind below last_value so deleted IDs/codes are never reused
            IF max_id > effective_cur THEN
              PERFORM setval(seq_name::regclass, max_id, TRUE);
            END IF;
          END IF;
        END IF;
      END $$`,
    ],
  },
  {
    version: '019_form_fields_role_type_and_reports_to',
    name: 'User Role Type & Structured Reports-To User References',
    description:
      'Add role_type and reports_to_user_id to users and reports_to_user_id to roles with safe ON DELETE SET NULL foreign keys, lookup indexes, and non-destructive missing-only role_type backfill.',
    statements: [
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'users'
        ) THEN
          ALTER TABLE users ADD COLUMN IF NOT EXISTS role_type VARCHAR(80);
          ALTER TABLE users ADD COLUMN IF NOT EXISTS reports_to_user_id INT REFERENCES users(id) ON DELETE SET NULL;
        END IF;
      END $$`,
      `CREATE INDEX IF NOT EXISTS idx_users_reports_to_user_id ON users (reports_to_user_id)`,
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'roles'
        ) THEN
          ALTER TABLE roles ADD COLUMN IF NOT EXISTS reports_to_user_id INT REFERENCES users(id) ON DELETE SET NULL;

          UPDATE roles
          SET role_type = 'System Administrator', updated_at = NOW()
          WHERE code = 'super_admin' AND (role_type IS NULL OR TRIM(role_type) = '');

          UPDATE roles
          SET role_type = 'Department Supervisor', updated_at = NOW()
          WHERE code = 'stitching_supervisor' AND (role_type IS NULL OR TRIM(role_type) = '');
        END IF;
      END $$`,
      `CREATE INDEX IF NOT EXISTS idx_roles_reports_to_user_id ON roles (reports_to_user_id)`,
    ],
  },
  {
    version: '020_operation_standard_time_phase1',
    name: 'Operation Standard Time Management Phase 1 Precision & Effective Dates',
    description:
      'Add standard_time_seconds and effective_from to manufacturing_operations, standard_time_seconds to operation_standard_history, widen minute precision to NUMERIC(14, 6), backfill safely, and enforce case-insensitive uniqueness on operation_code.',
    statements: [
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'manufacturing_operations'
        ) THEN
          ALTER TABLE manufacturing_operations ADD COLUMN IF NOT EXISTS effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW();
          ALTER TABLE manufacturing_operations ADD COLUMN IF NOT EXISTS standard_time_seconds NUMERIC(14, 4);
          ALTER TABLE manufacturing_operations ALTER COLUMN standard_time_minutes TYPE NUMERIC(14, 6);
          ALTER TABLE manufacturing_operations ALTER COLUMN standard_time_value TYPE NUMERIC(14, 6);

          UPDATE manufacturing_operations mo
          SET standard_time_seconds = CASE
                WHEN LOWER(COALESCE(mo.time_unit, 'Minutes')) = 'seconds' AND mo.standard_time_value IS NOT NULL AND mo.standard_time_value > 0
                  THEN ROUND(mo.standard_time_value, 4)
                WHEN mo.standard_time_value IS NOT NULL AND mo.standard_time_value > 0
                  THEN ROUND(mo.standard_time_value * 60, 4)
                ELSE ROUND(mo.standard_time_minutes * 60, 4)
              END
          WHERE mo.standard_time_seconds IS NULL;

          IF EXISTS (
            SELECT 1 FROM information_schema.tables
            WHERE table_schema = 'public' AND table_name = 'operation_standard_history'
          ) THEN
            UPDATE manufacturing_operations mo
            SET effective_from = sub.effective_from
            FROM (
              SELECT DISTINCT ON (operation_id) operation_id, effective_from
              FROM operation_standard_history
              WHERE product_id IS NULL
              ORDER BY operation_id, effective_from DESC, id DESC
            ) sub
            WHERE mo.id = sub.operation_id
              AND sub.effective_from IS NOT NULL;
          END IF;

          BEGIN
            CREATE UNIQUE INDEX IF NOT EXISTS uq_manufacturing_operations_code_ci
              ON manufacturing_operations (LOWER(TRIM(operation_code)));
          EXCEPTION WHEN unique_violation THEN
            CREATE INDEX IF NOT EXISTS idx_manufacturing_operations_code_ci
              ON manufacturing_operations (LOWER(TRIM(operation_code)));
          END;
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'operation_standard_history'
        ) THEN
          ALTER TABLE operation_standard_history ADD COLUMN IF NOT EXISTS standard_time_seconds NUMERIC(14, 4);
          ALTER TABLE operation_standard_history ALTER COLUMN standard_time_minutes TYPE NUMERIC(14, 6);
          ALTER TABLE operation_standard_history ALTER COLUMN standard_time_value TYPE NUMERIC(14, 6);

          UPDATE operation_standard_history osh
          SET standard_time_seconds = CASE
                WHEN LOWER(COALESCE(osh.time_unit, 'Minutes')) = 'seconds' AND osh.standard_time_value IS NOT NULL AND osh.standard_time_value > 0
                  THEN ROUND(osh.standard_time_value, 4)
                WHEN osh.standard_time_value IS NOT NULL AND osh.standard_time_value > 0
                  THEN ROUND(osh.standard_time_value * 60, 4)
                ELSE ROUND(osh.standard_time_minutes * 60, 4)
              END
          WHERE osh.standard_time_seconds IS NULL;
        END IF;
      END $$`,
    ],
  },
  {
    version: '021_hardware_button_work_completion_phase3',
    name: 'Hardware Button Integration & Work Completion Recording Phase 3',
    description:
      'Add Phase 3 completion quantity tracking on assignments, sequential work-cycle timing audit fields on task_time_sessions, LED & test isolation fields on hardware_production_events, device metadata on hardware_device_mappings, and configurable 30s double-touch protection on performance_scoring_policies.',
    statements: [
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'employee_operation_assignments'
        ) THEN
          ALTER TABLE employee_operation_assignments ADD COLUMN IF NOT EXISTS assigned_qty NUMERIC(12, 4);
          ALTER TABLE employee_operation_assignments ADD COLUMN IF NOT EXISTS completed_qty NUMERIC(12, 4) NOT NULL DEFAULT 0;
          ALTER TABLE employee_operation_assignments ADD COLUMN IF NOT EXISTS remaining_qty NUMERIC(12, 4);
          ALTER TABLE employee_operation_assignments ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

          UPDATE employee_operation_assignments
          SET assigned_qty = daily_target
          WHERE assigned_qty IS NULL AND daily_target IS NOT NULL AND daily_target > 0;

          UPDATE employee_operation_assignments
          SET remaining_qty = GREATEST(0, COALESCE(assigned_qty, 0) - COALESCE(completed_qty, 0))
          WHERE assigned_qty IS NOT NULL AND remaining_qty IS NULL;
        END IF;
      END $$`,
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'task_time_sessions'
        ) THEN
          ALTER TABLE task_time_sessions ADD COLUMN IF NOT EXISTS assignment_id BIGINT REFERENCES employee_operation_assignments(id) ON DELETE SET NULL;
          ALTER TABLE task_time_sessions ADD COLUMN IF NOT EXISTS cycle_number INT NOT NULL DEFAULT 1;
          ALTER TABLE task_time_sessions ADD COLUMN IF NOT EXISTS excluded_pause_seconds INT NOT NULL DEFAULT 0;
          ALTER TABLE task_time_sessions ADD COLUMN IF NOT EXISTS actual_productive_seconds NUMERIC(12, 3);
          ALTER TABLE task_time_sessions ADD COLUMN IF NOT EXISTS completion_event_id BIGINT;
          ALTER TABLE task_time_sessions ADD COLUMN IF NOT EXISTS auto_started_from_session_id BIGINT;
          ALTER TABLE task_time_sessions ADD COLUMN IF NOT EXISTS pause_history JSONB NOT NULL DEFAULT '[]'::jsonb;
          ALTER TABLE task_time_sessions ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;

          BEGIN
            CREATE UNIQUE INDEX IF NOT EXISTS uq_task_sessions_one_running_per_emp
              ON task_time_sessions (employee_id)
              WHERE status = 'running';
          EXCEPTION WHEN unique_violation THEN
            CREATE INDEX IF NOT EXISTS idx_task_sessions_running_emp
              ON task_time_sessions (employee_id, status)
              WHERE status = 'running';
          END;

          CREATE INDEX IF NOT EXISTS idx_task_sessions_assignment_status
            ON task_time_sessions (assignment_id, status, started_at DESC);
        END IF;
      END $$`,
      `DO $$
      DECLARE
        con_name TEXT;
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'hardware_production_events'
        ) THEN
          ALTER TABLE hardware_production_events ADD COLUMN IF NOT EXISTS device_id VARCHAR(120);
          ALTER TABLE hardware_production_events ADD COLUMN IF NOT EXISTS sequence_number BIGINT;
          ALTER TABLE hardware_production_events ADD COLUMN IF NOT EXISTS work_cycle_id BIGINT REFERENCES task_time_sessions(id) ON DELETE SET NULL;
          ALTER TABLE hardware_production_events ADD COLUMN IF NOT EXISTS cycle_started_at TIMESTAMPTZ;
          ALTER TABLE hardware_production_events ADD COLUMN IF NOT EXISTS cycle_completed_at TIMESTAMPTZ;
          ALTER TABLE hardware_production_events ADD COLUMN IF NOT EXISTS excluded_pause_seconds INT NOT NULL DEFAULT 0;
          ALTER TABLE hardware_production_events ADD COLUMN IF NOT EXISTS actual_duration_seconds NUMERIC(12, 3);
          ALTER TABLE hardware_production_events ADD COLUMN IF NOT EXISTS led_indicator VARCHAR(20);
          ALTER TABLE hardware_production_events ADD COLUMN IF NOT EXISTS led_reason TEXT;
          ALTER TABLE hardware_production_events ADD COLUMN IF NOT EXISTS is_test_event BOOLEAN NOT NULL DEFAULT FALSE;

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
                'rejected_no_active_cycle',
                'rejected_paused_cycle',
                'rejected_cancelled_cycle',
                'rejected_assignment_completed',
                'rejected_inconsistent_timing',
                'test_event',
                'exception_expired_assignment',
                'exception_invalid_operation',
                'exception_invalid_timestamp',
                'exception_missing_reference',
                'exception_validation_error',
                'resolved_accepted',
                'resolved_discarded'
              )
            );

          CREATE INDEX IF NOT EXISTS idx_hw_prod_events_assignment_id
            ON hardware_production_events (assignment_id, id DESC);
          CREATE INDEX IF NOT EXISTS idx_hw_prod_events_hw_seq
            ON hardware_production_events (UPPER(TRIM(hardware_id)), sequence_number);
          CREATE INDEX IF NOT EXISTS idx_hw_prod_events_is_test
            ON hardware_production_events (is_test_event, event_timestamp DESC);
        END IF;
      END $$`,
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'hardware_device_mappings'
        ) THEN
          ALTER TABLE hardware_device_mappings ADD COLUMN IF NOT EXISTS device_type VARCHAR(60) DEFAULT 'http_button';
          ALTER TABLE hardware_device_mappings ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
          ALTER TABLE hardware_device_mappings ADD COLUMN IF NOT EXISTS last_sequence_number BIGINT;

          BEGIN
            CREATE UNIQUE INDEX IF NOT EXISTS uq_hw_device_mappings_active_emp
              ON hardware_device_mappings (employee_id)
              WHERE is_active = TRUE AND employee_id IS NOT NULL;
          EXCEPTION WHEN unique_violation THEN
            NULL;
          END;
        END IF;
      END $$`,
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'performance_scoring_policies'
        ) THEN
          ALTER TABLE performance_scoring_policies
            ADD COLUMN IF NOT EXISTS double_touch_protection_seconds INT NOT NULL DEFAULT 30;
        END IF;
      END $$`,
    ],
  },
  {
    version: '022_performance_calculation_engine_phase4',
    name: 'Employee Performance Calculation Engine Phase 4',
    description:
      'Extend performance_scoring_policies & history with Phase 4 minimum data thresholds, pause approval policies, outlier detection thresholds, and configurable efficiency categories; add auditable performance_calculation_runs, performance_calculation_results, and performance_calculation_flags tables.',
    statements: [
      `DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'performance_scoring_policies'
        ) THEN
          ALTER TABLE performance_scoring_policies ADD COLUMN IF NOT EXISTS min_completed_units INT NOT NULL DEFAULT 1;
          ALTER TABLE performance_scoring_policies ADD COLUMN IF NOT EXISTS min_productive_minutes NUMERIC(8, 2) NOT NULL DEFAULT 0;
          ALTER TABLE performance_scoring_policies ADD COLUMN IF NOT EXISTS min_completed_cycles INT NOT NULL DEFAULT 1;
          ALTER TABLE performance_scoring_policies ADD COLUMN IF NOT EXISTS only_exclude_approved_pauses BOOLEAN NOT NULL DEFAULT TRUE;
          ALTER TABLE performance_scoring_policies ADD COLUMN IF NOT EXISTS approved_pause_categories JSONB NOT NULL DEFAULT '["approved_break","machine_breakdown","material_changeover","supervisor_approved"]'::jsonb;
          ALTER TABLE performance_scoring_policies ADD COLUMN IF NOT EXISTS efficiency_categories JSONB NOT NULL DEFAULT '[{"label":"Excellent","min_pct":120,"max_pct":null,"color":"emerald"},{"label":"Very Good","min_pct":110,"max_pct":119.99,"color":"sky"},{"label":"Meeting Standard","min_pct":100,"max_pct":109.99,"color":"indigo"},{"label":"Needs Improvement","min_pct":90,"max_pct":99.99,"color":"amber"},{"label":"Attention Required","min_pct":0,"max_pct":89.99,"color":"rose"}]'::jsonb;
          ALTER TABLE performance_scoring_policies ADD COLUMN IF NOT EXISTS fast_cycle_threshold_ratio NUMERIC(5, 2) NOT NULL DEFAULT 0.35;
          ALTER TABLE performance_scoring_policies ADD COLUMN IF NOT EXISTS slow_cycle_threshold_ratio NUMERIC(5, 2) NOT NULL DEFAULT 3.00;
          ALTER TABLE performance_scoring_policies ADD COLUMN IF NOT EXISTS repeated_fast_cycle_count INT NOT NULL DEFAULT 3;
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name = 'performance_scoring_policy_history'
        ) THEN
          ALTER TABLE performance_scoring_policy_history ADD COLUMN IF NOT EXISTS min_completed_units INT NOT NULL DEFAULT 1;
          ALTER TABLE performance_scoring_policy_history ADD COLUMN IF NOT EXISTS min_productive_minutes NUMERIC(8, 2) NOT NULL DEFAULT 0;
          ALTER TABLE performance_scoring_policy_history ADD COLUMN IF NOT EXISTS min_completed_cycles INT NOT NULL DEFAULT 1;
          ALTER TABLE performance_scoring_policy_history ADD COLUMN IF NOT EXISTS only_exclude_approved_pauses BOOLEAN NOT NULL DEFAULT TRUE;
          ALTER TABLE performance_scoring_policy_history ADD COLUMN IF NOT EXISTS approved_pause_categories JSONB NOT NULL DEFAULT '["approved_break","machine_breakdown","material_changeover","supervisor_approved"]'::jsonb;
          ALTER TABLE performance_scoring_policy_history ADD COLUMN IF NOT EXISTS efficiency_categories JSONB NOT NULL DEFAULT '[{"label":"Excellent","min_pct":120,"max_pct":null,"color":"emerald"},{"label":"Very Good","min_pct":110,"max_pct":119.99,"color":"sky"},{"label":"Meeting Standard","min_pct":100,"max_pct":109.99,"color":"indigo"},{"label":"Needs Improvement","min_pct":90,"max_pct":99.99,"color":"amber"},{"label":"Attention Required","min_pct":0,"max_pct":89.99,"color":"rose"}]'::jsonb;
          ALTER TABLE performance_scoring_policy_history ADD COLUMN IF NOT EXISTS fast_cycle_threshold_ratio NUMERIC(5, 2) NOT NULL DEFAULT 0.35;
          ALTER TABLE performance_scoring_policy_history ADD COLUMN IF NOT EXISTS slow_cycle_threshold_ratio NUMERIC(5, 2) NOT NULL DEFAULT 3.00;
          ALTER TABLE performance_scoring_policy_history ADD COLUMN IF NOT EXISTS repeated_fast_cycle_count INT NOT NULL DEFAULT 3;
        END IF;
      END $$`,

      `CREATE TABLE IF NOT EXISTS performance_calculation_runs (
        id BIGSERIAL PRIMARY KEY,
        run_uid VARCHAR(80) UNIQUE NOT NULL,
        period_type VARCHAR(20) NOT NULL CHECK (period_type IN ('daily', 'weekly', 'monthly', 'shift', 'custom')),
        period_start DATE NOT NULL,
        period_end DATE NOT NULL,
        shift_id INT REFERENCES manufacturing_shifts(id) ON DELETE SET NULL,
        department_id INT REFERENCES departments(id) ON DELETE SET NULL,
        team_name VARCHAR(150),
        line_name VARCHAR(150),
        policy_id INT REFERENCES performance_scoring_policies(id) ON DELETE SET NULL,
        policy_version INT NOT NULL DEFAULT 1,
        policy_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        triggered_by VARCHAR(255) NOT NULL,
        trigger_source VARCHAR(30) NOT NULL DEFAULT 'manual' CHECK (trigger_source IN ('manual', 'recalculation', 'api')),
        notes TEXT DEFAULT '',
        employee_count INT NOT NULL DEFAULT 0,
        flagged_count INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_perf_calc_runs_period
        ON performance_calculation_runs (period_type, period_start DESC, period_end DESC, id DESC)`,

      `CREATE TABLE IF NOT EXISTS performance_calculation_results (
        id BIGSERIAL PRIMARY KEY,
        run_id BIGINT NOT NULL REFERENCES performance_calculation_runs(id) ON DELETE CASCADE,
        employee_id INT NOT NULL REFERENCES performance_employees(id) ON DELETE RESTRICT,
        emp_id VARCHAR(50) NOT NULL,
        employee_name VARCHAR(200) NOT NULL,
        department_id INT REFERENCES departments(id) ON DELETE SET NULL,
        department_name VARCHAR(150),
        team_name VARCHAR(150),
        line_name VARCHAR(150),
        hardware_id VARCHAR(100),
        employee_status VARCHAR(30),
        completed_units NUMERIC(14, 4) NOT NULL DEFAULT 0,
        completed_cycles INT NOT NULL DEFAULT 0,
        incomplete_cycles INT NOT NULL DEFAULT 0,
        excluded_events_count INT NOT NULL DEFAULT 0,
        standard_time_earned_seconds NUMERIC(14, 3) NOT NULL DEFAULT 0,
        actual_work_duration_seconds NUMERIC(14, 3) NOT NULL DEFAULT 0,
        approved_pause_seconds NUMERIC(14, 3) NOT NULL DEFAULT 0,
        unapproved_pause_seconds NUMERIC(14, 3) NOT NULL DEFAULT 0,
        approved_downtime_seconds NUMERIC(14, 3) NOT NULL DEFAULT 0,
        actual_productive_seconds NUMERIC(14, 3) NOT NULL DEFAULT 0,
        efficiency_pct NUMERIC(8, 2),
        has_sufficient_data BOOLEAN NOT NULL DEFAULT FALSE,
        insufficient_data_reason TEXT DEFAULT '',
        performance_category VARCHAR(120),
        operation_breakdown JSONB NOT NULL DEFAULT '[]'::jsonb,
        shift_breakdown JSONB NOT NULL DEFAULT '[]'::jsonb,
        flag_count INT NOT NULL DEFAULT 0,
        has_critical_flags BOOLEAN NOT NULL DEFAULT FALSE,
        calculation_status VARCHAR(40) NOT NULL DEFAULT 'calculated' CHECK (calculation_status IN ('calculated', 'insufficient_data', 'incomplete_or_invalid', 'no_work')),
        generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_perf_calc_results_run_emp
        ON performance_calculation_results (run_id, employee_id)`,
      `CREATE INDEX IF NOT EXISTS idx_perf_calc_results_dept
        ON performance_calculation_results (department_id, generated_at DESC)`,

      `CREATE TABLE IF NOT EXISTS performance_calculation_flags (
        id BIGSERIAL PRIMARY KEY,
        run_id BIGINT REFERENCES performance_calculation_runs(id) ON DELETE SET NULL,
        employee_id INT REFERENCES performance_employees(id) ON DELETE CASCADE,
        emp_id VARCHAR(50),
        operation_id INT REFERENCES manufacturing_operations(id) ON DELETE SET NULL,
        assignment_id BIGINT REFERENCES employee_operation_assignments(id) ON DELETE SET NULL,
        work_cycle_id BIGINT REFERENCES task_time_sessions(id) ON DELETE SET NULL,
        hardware_event_id BIGINT REFERENCES hardware_production_events(id) ON DELETE SET NULL,
        flag_code VARCHAR(60) NOT NULL,
        severity VARCHAR(20) NOT NULL DEFAULT 'warning' CHECK (severity IN ('warning', 'critical')),
        flag_category VARCHAR(30) NOT NULL DEFAULT 'timing' CHECK (flag_category IN ('timing', 'pause', 'hardware', 'mapping', 'outlier', 'incomplete')),
        description TEXT NOT NULL,
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        review_status VARCHAR(30) NOT NULL DEFAULT 'open' CHECK (review_status IN ('open', 'acknowledged', 'corrected', 'dismissed')),
        reviewed_by VARCHAR(255),
        reviewed_at TIMESTAMPTZ,
        resolution_notes TEXT DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_perf_calc_flags_status
        ON performance_calculation_flags (review_status, severity, created_at DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_perf_calc_flags_emp
        ON performance_calculation_flags (employee_id, review_status, created_at DESC)`,
    ],
  },
  {
    version: '023_performance_report_history_phase6',
    name: 'Performance Report Generation History Phase 6',
    description:
      'Add additive metadata-only performance_report_history table to track generated employee, operation, department, and shift performance reports (screen/xlsx/csv/pdf/print) with department scoping and zero personal record duplication.',
    statements: [
      `CREATE TABLE IF NOT EXISTS performance_report_history (
        id BIGSERIAL PRIMARY KEY,
        report_name VARCHAR(200) NOT NULL,
        report_type VARCHAR(40) NOT NULL CHECK (
          report_type IN ('employees', 'operations', 'departments', 'shifts')
        ),
        period_preset VARCHAR(30) NOT NULL DEFAULT 'custom',
        period_start DATE NOT NULL,
        period_end DATE NOT NULL,
        department_id INT REFERENCES departments(id) ON DELETE SET NULL,
        department_name VARCHAR(150),
        format VARCHAR(16) NOT NULL CHECK (format IN ('screen', 'xlsx', 'csv', 'pdf', 'print')),
        row_count INT NOT NULL DEFAULT 0,
        evaluated_employee_count INT NOT NULL DEFAULT 0,
        total_completed_units NUMERIC(14, 3) NOT NULL DEFAULT 0,
        overall_efficiency_pct NUMERIC(8, 2),
        filter_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
        generated_by_user_id INT,
        generated_by_email VARCHAR(255) NOT NULL,
        generation_status VARCHAR(24) NOT NULL DEFAULT 'completed' CHECK (
          generation_status IN ('completed', 'failed')
        ),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      `CREATE INDEX IF NOT EXISTS idx_perf_report_history_dept_created
        ON performance_report_history (department_id, created_at DESC, id DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_perf_report_history_user_created
        ON performance_report_history (generated_by_user_id, created_at DESC, id DESC)`,
    ],
  },
];


