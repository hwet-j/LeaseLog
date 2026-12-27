.class public Lcom/rentmanager/app/AssistantProvider;
.super Landroid/content/ContentProvider;
.source "AssistantProvider.java"

# 비서가 approve 로 맡긴 저장 명령(JSON). MainActivity.takeApproved 가 한 번 꺼내 쓴다.
.field public static volatile approved:Ljava/lang/String;

# 비서 앱(com.hwetj.assistant)과 가계부 앱(com.hwetj.flowledger, 월세 입금 자동 반영용)에게만 스냅샷 파일을 내주는 읽기 전용 제공자.
# 사용법: ContentResolver.call(content://com.rentmanager.app.assistant, "snapshot", null, null)
#   -> Bundle{json:String, ts:long} | Bundle{error: forbidden|no_snapshot|unknown_method|read_failed}
# 저장 명령 맡기기(비서 앱만): call(…, "approve", <명령 JSON>, null) -> Bundle{json:"{\"ok\":true}"} | Bundle{error: forbidden|invalid}
#   인텐트는 누가 보냈는지 믿을 수 없어서, 바로 저장(auto)은 여기 맡긴 명령만 실행한다.
# query/insert/update/delete/getType 은 아무것도 노출하지 않는다.

.method public constructor <init>()V
    .locals 0

    invoke-direct {p0}, Landroid/content/ContentProvider;-><init>()V

    return-void
.end method

.method private isAllowed(Ljava/lang/String;)Z
    .locals 2

    if-nez p1, :cond_nn

    const/4 v0, 0x0

    return v0

    :cond_nn
    const-string v0, "com.hwetj.assistant"

    invoke-virtual {v0, p1}, Ljava/lang/String;->equals(Ljava/lang/Object;)Z

    move-result v1

    if-nez v1, :cond_ok

    const-string v0, "com.hwetj.flowledger"

    invoke-virtual {v0, p1}, Ljava/lang/String;->equals(Ljava/lang/Object;)Z

    move-result v1

    if-nez v1, :cond_ok

    const/4 v0, 0x0

    return v0

    :cond_ok
    const/4 v0, 0x1

    return v0
.end method

.method private matches(Ljava/lang/String;Z)Z
    .locals 1

    if-eqz p2, :cond_any

    const-string v0, "com.hwetj.assistant"

    invoke-virtual {v0, p1}, Ljava/lang/String;->equals(Ljava/lang/Object;)Z

    move-result v0

    return v0

    :cond_any
    invoke-direct {p0, p1}, Lcom/rentmanager/app/AssistantProvider;->isAllowed(Ljava/lang/String;)Z

    move-result v0

    return v0
.end method

.method private approve(Ljava/lang/String;)Landroid/os/Bundle;
    .locals 3

    new-instance v0, Landroid/os/Bundle;

    invoke-direct {v0}, Landroid/os/Bundle;-><init>()V

    const/4 v1, 0x1

    invoke-direct {p0, v1}, Lcom/rentmanager/app/AssistantProvider;->callerAllowed(Z)Z

    move-result v1

    if-nez v1, :cond_ok

    const-string v1, "error"

    const-string v2, "forbidden"

    invoke-virtual {v0, v1, v2}, Landroid/os/Bundle;->putString(Ljava/lang/String;Ljava/lang/String;)V

    return-object v0

    :cond_ok
    if-eqz p1, :cond_bad

    invoke-virtual {p1}, Ljava/lang/String;->length()I

    move-result v1

    const/16 v2, 0x1f40

    if-gt v1, v2, :cond_bad

    sput-object p1, Lcom/rentmanager/app/AssistantProvider;->approved:Ljava/lang/String;

    const-string v1, "json"

    const-string v2, "{\"ok\":true}"

    invoke-virtual {v0, v1, v2}, Landroid/os/Bundle;->putString(Ljava/lang/String;Ljava/lang/String;)V

    return-object v0

    :cond_bad
    const-string v1, "error"

    const-string v2, "invalid"

    invoke-virtual {v0, v1, v2}, Landroid/os/Bundle;->putString(Ljava/lang/String;Ljava/lang/String;)V

    return-object v0
.end method

# p1 = 비서 앱만 허용할지
.method private callerAllowed(Z)Z
    .locals 6

    :try_start_0
    const-string v1, "com.hwetj.assistant"

    invoke-virtual {p0}, Landroid/content/ContentProvider;->getCallingPackage()Ljava/lang/String;

    move-result-object v0

    if-eqz v0, :cond_uid

    invoke-direct {p0, v0, p1}, Lcom/rentmanager/app/AssistantProvider;->matches(Ljava/lang/String;Z)Z

    move-result v2

    if-eqz v2, :cond_uid

    const/4 v0, 0x1

    return v0

    :cond_uid
    invoke-virtual {p0}, Landroid/content/ContentProvider;->getContext()Landroid/content/Context;

    move-result-object v0

    invoke-virtual {v0}, Landroid/content/Context;->getPackageManager()Landroid/content/pm/PackageManager;

    move-result-object v0

    invoke-static {}, Landroid/os/Binder;->getCallingUid()I

    move-result v2

    invoke-virtual {v0, v2}, Landroid/content/pm/PackageManager;->getPackagesForUid(I)[Ljava/lang/String;

    move-result-object v0

    if-eqz v0, :cond_no

    array-length v2, v0

    const/4 v3, 0x0

    :goto_loop
    if-ge v3, v2, :cond_no

    aget-object v4, v0, v3

    invoke-direct {p0, v4, p1}, Lcom/rentmanager/app/AssistantProvider;->matches(Ljava/lang/String;Z)Z

    move-result v5

    if-nez v5, :cond_yes

    add-int/lit8 v3, v3, 0x1

    goto :goto_loop

    :cond_yes
    const/4 v0, 0x1

    return v0
    :try_end_0
    .catch Ljava/lang/Exception; {:try_start_0 .. :try_end_0} :catch_0

    :cond_no
    const/4 v0, 0x0

    return v0

    :catch_0
    move-exception v0

    const/4 v0, 0x0

    return v0
.end method

.method public call(Ljava/lang/String;Ljava/lang/String;Landroid/os/Bundle;)Landroid/os/Bundle;
    .locals 6

    const-string v0, "approve"

    invoke-virtual {v0, p1}, Ljava/lang/String;->equals(Ljava/lang/Object;)Z

    move-result v0

    if-eqz v0, :cond_read

    invoke-direct {p0, p2}, Lcom/rentmanager/app/AssistantProvider;->approve(Ljava/lang/String;)Landroid/os/Bundle;

    move-result-object v0

    return-object v0

    :cond_read
    new-instance v0, Landroid/os/Bundle;

    invoke-direct {v0}, Landroid/os/Bundle;-><init>()V

    const-string v1, "snapshot"

    invoke-virtual {v1, p1}, Ljava/lang/String;->equals(Ljava/lang/Object;)Z

    move-result v1

    if-nez v1, :cond_snap

    const-string v1, "error"

    const-string v2, "unknown_method"

    invoke-virtual {v0, v1, v2}, Landroid/os/Bundle;->putString(Ljava/lang/String;Ljava/lang/String;)V

    return-object v0

    :cond_snap
    const/4 v1, 0x0

    invoke-direct {p0, v1}, Lcom/rentmanager/app/AssistantProvider;->callerAllowed(Z)Z

    move-result v1

    if-nez v1, :cond_ok

    const-string v1, "error"

    const-string v2, "forbidden"

    invoke-virtual {v0, v1, v2}, Landroid/os/Bundle;->putString(Ljava/lang/String;Ljava/lang/String;)V

    return-object v0

    :cond_ok
    :try_start_0
    invoke-virtual {p0}, Landroid/content/ContentProvider;->getContext()Landroid/content/Context;

    move-result-object v2

    invoke-virtual {v2}, Landroid/content/Context;->getFilesDir()Ljava/io/File;

    move-result-object v2

    new-instance v1, Ljava/io/File;

    const-string v3, "assistant_snapshot.json"

    invoke-direct {v1, v2, v3}, Ljava/io/File;-><init>(Ljava/io/File;Ljava/lang/String;)V

    invoke-virtual {v1}, Ljava/io/File;->exists()Z

    move-result v2

    if-eqz v2, :cond_none

    invoke-virtual {v1}, Ljava/io/File;->length()J

    move-result-wide v2

    long-to-int v2, v2

    new-array v3, v2, [B

    new-instance v4, Ljava/io/FileInputStream;

    invoke-direct {v4, v1}, Ljava/io/FileInputStream;-><init>(Ljava/io/File;)V

    new-instance v5, Ljava/io/DataInputStream;

    invoke-direct {v5, v4}, Ljava/io/DataInputStream;-><init>(Ljava/io/InputStream;)V

    invoke-virtual {v5, v3}, Ljava/io/DataInputStream;->readFully([B)V

    invoke-virtual {v5}, Ljava/io/DataInputStream;->close()V

    new-instance v4, Ljava/lang/String;

    const-string v5, "UTF-8"

    invoke-direct {v4, v3, v5}, Ljava/lang/String;-><init>([BLjava/lang/String;)V

    const-string v5, "json"

    invoke-virtual {v0, v5, v4}, Landroid/os/Bundle;->putString(Ljava/lang/String;Ljava/lang/String;)V

    invoke-virtual {v1}, Ljava/io/File;->lastModified()J

    move-result-wide v2

    const-string v5, "ts"

    invoke-virtual {v0, v5, v2, v3}, Landroid/os/Bundle;->putLong(Ljava/lang/String;J)V
    :try_end_0
    .catch Ljava/lang/Exception; {:try_start_0 .. :try_end_0} :catch_0

    return-object v0

    :cond_none
    const-string v1, "error"

    const-string v2, "no_snapshot"

    invoke-virtual {v0, v1, v2}, Landroid/os/Bundle;->putString(Ljava/lang/String;Ljava/lang/String;)V

    return-object v0

    :catch_0
    move-exception v1

    new-instance v0, Landroid/os/Bundle;

    invoke-direct {v0}, Landroid/os/Bundle;-><init>()V

    const-string v1, "error"

    const-string v2, "read_failed"

    invoke-virtual {v0, v1, v2}, Landroid/os/Bundle;->putString(Ljava/lang/String;Ljava/lang/String;)V

    return-object v0
.end method

.method public delete(Landroid/net/Uri;Ljava/lang/String;[Ljava/lang/String;)I
    .locals 1

    const/4 v0, 0x0

    return v0
.end method

.method public getType(Landroid/net/Uri;)Ljava/lang/String;
    .locals 1

    const/4 v0, 0x0

    return-object v0
.end method

.method public insert(Landroid/net/Uri;Landroid/content/ContentValues;)Landroid/net/Uri;
    .locals 1

    const/4 v0, 0x0

    return-object v0
.end method

.method public onCreate()Z
    .locals 1

    const/4 v0, 0x1

    return v0
.end method

.method public query(Landroid/net/Uri;[Ljava/lang/String;Ljava/lang/String;[Ljava/lang/String;Ljava/lang/String;)Landroid/database/Cursor;
    .locals 1

    const/4 v0, 0x0

    return-object v0
.end method

.method public update(Landroid/net/Uri;Landroid/content/ContentValues;Ljava/lang/String;[Ljava/lang/String;)I
    .locals 1

    const/4 v0, 0x0

    return v0
.end method
