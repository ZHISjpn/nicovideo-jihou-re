// 「了解しました」ボタンで、この画面（タブ）を閉じる
document.getElementById("close").addEventListener("click", () => {
  window.close();
  // 閉じられなかった場合（ブラウザの制限）は、手動で閉じるよう案内する
  setTimeout(() => { document.getElementById("manual").style.display = "block"; }, 400);
});
