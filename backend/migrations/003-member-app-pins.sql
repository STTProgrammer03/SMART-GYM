SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF OBJECT_ID(N'dbo.member_app_pins', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.member_app_pins (
        staff_id nvarchar(128) NOT NULL PRIMARY KEY,
        pin_hash varchar(200) NOT NULL,
        updated_at datetime2(3) NOT NULL,
        CONSTRAINT FK_member_app_pins_staff FOREIGN KEY (staff_id)
            REFERENCES dbo.isapi_staff(id) ON DELETE CASCADE
    );
END;
COMMIT TRANSACTION;
