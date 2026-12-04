SET XACT_ABORT ON;
IF COL_LENGTH(N'dbo.member_app_profiles', N'push_enabled') IS NULL
    ALTER TABLE dbo.member_app_profiles ADD push_enabled bit NOT NULL
        CONSTRAINT DF_member_app_profiles_push_enabled DEFAULT (1);
