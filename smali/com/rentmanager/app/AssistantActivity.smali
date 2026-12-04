.class public Lcom/rentmanager/app/AssistantActivity;
.super Lcom/rentmanager/app/MainActivity;
.source "AssistantActivity.java"

# 비서의 백그라운드 입력용 투명 화면. MainActivity 와 같은 WebView·저장소를 쓰지만
# 화면에 보이지 않고(alpha 0) 터치도 받지 않으며, 저장 뒤 JS 가 스스로 닫는다.

.method public constructor <init>()V
    .locals 0

    invoke-direct {p0}, Lcom/rentmanager/app/MainActivity;-><init>()V

    return-void
.end method

.method protected onCreate(Landroid/os/Bundle;)V
    .locals 2

    invoke-super {p0, p1}, Lcom/rentmanager/app/MainActivity;->onCreate(Landroid/os/Bundle;)V

    invoke-virtual {p0}, Landroid/app/Activity;->getWindow()Landroid/view/Window;

    move-result-object v0

    const/16 v1, 0x10

    invoke-virtual {v0, v1}, Landroid/view/Window;->addFlags(I)V

    invoke-virtual {v0}, Landroid/view/Window;->getDecorView()Landroid/view/View;

    move-result-object v0

    const/4 v1, 0x0

    invoke-virtual {v0, v1}, Landroid/view/View;->setAlpha(F)V

    return-void
.end method
