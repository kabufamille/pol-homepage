// お取り置きの受付（GAS側の RESERVATION_OPEN と合わせる）。2026-11-05 休止中＝false
const RESERVATION_OPEN = false;

window.onerror = function (msg, url, lineNo, columnNo, error) {
    alert('システムエラーが発生しました: ' + msg);
    return false;
};

document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('reservation-form');
    const successMessage = document.getElementById('success-message');
    const formContainer = document.querySelector('.reservation-form');
    const totalPriceSpan = document.getElementById('total-price');

    // Submitボタンのクリックイベントでバリデーションチェックを明示的に行う
    // (モバイルでHTML5バリデーションが沈黙する場合の対策)
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) {
        submitBtn.addEventListener('click', (e) => {
            if (!form.checkValidity()) {
                const invalidInput = form.querySelector(':invalid');
                if (invalidInput) {
                    // ラベルを取得してエラーメッセージを作成
                    const label = form.querySelector(`label[for="${invalidInput.id}"]`);
                    let fieldName = "入力項目";
                    if (label) {
                        fieldName = label.textContent.replace('*', '').trim();
                    } else if (invalidInput.name === 'product') {
                        fieldName = '商品';
                    }

                    alert(`「${fieldName}」を確認してください。\n必須項目か、入力内容が正しくありません。`);
                }
            }
        });
    }

    // 今日の日付を取得して、受取希望日の最小値を設定
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    // 2026-12-31 日本時間の日付で決める（toISOString は世界標準時なので、朝9時前は当日が選べてしまった）
    const minDate = tomorrow.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
    const pickupDateInput = document.getElementById('pickup-date');
    if (pickupDateInput) pickupDateInput.setAttribute('min', minDate);

    const productListContainer = document.getElementById('product-list-container');
    const PRODUCT_Key = 'pol_product_data';

    // デフォルトの商品データ (読み込み失敗時の最終防衛ライン)
    const DEFAULT_PRODUCTS = [
        {
            category: "焼き菓子",
            items: [
                { id: "p-matcha-pound", name: "抹茶パウンドケーキ", price: 350 },
                { id: "p-pound-cake", name: "プレーンパウンド", price: 300 },
                { id: "p-financier", name: "フィナンシェ", price: 280 },
                { id: "p-boule-de-neige", name: "ブールドネージュ", price: 280 },
                { id: "p-muffin", name: "マフィン", price: 320 },
                { id: "p-diamant-cookie", name: "ディアマンクッキー", price: 300 }
            ]
        }
    ];

    let productCheckboxes = [];

    // 商品データを読み込んで表示する
    const loadAndRenderProducts = async () => {
        let categories = null;

        try {
            // 常にサーバーから最新の products.json を取得する (LocalStorage の古いキャッシュを無視)
            const response = await fetch(`products.json?t=${Date.now()}`);
            if (response.ok) {
                categories = await response.json();
                console.log('Loaded products from server JSON');
                
                // 必要であれば次回以降のオフライン用途等で更新しておく
                localStorage.setItem(PRODUCT_Key, JSON.stringify(categories));
            }
        } catch (e) {
            console.warn('Dynamic loading failed, falling back to defaults:', e);
        }

        // 全て失敗した場合はデフォルトデータを使用
        if (!categories || categories.length === 0) {
            categories = DEFAULT_PRODUCTS;
            console.log('Using default backup products');
        }

        renderProducts(categories);
    };

    function renderProducts(categories) {
        if (!productListContainer) return;

        productListContainer.innerHTML = '';
        categories.forEach(cat => {
            const catDiv = document.createElement('div');
            catDiv.className = 'product-category';
            catDiv.innerHTML = `<h4 class="product-category-title">${cat.category}</h4>`;

            cat.items.forEach(item => {
                const itemDiv = document.createElement('div');
                itemDiv.className = 'product-checkbox-item';
                const qtyId = 'qty-' + item.id;
                itemDiv.innerHTML = `
                    <div class="product-checkbox-label">
                        <input type="checkbox" id="${item.id}" name="product" value="${item.name}" data-price="${item.price}">
                        <label for="${item.id}">${item.name} (¥${item.price.toLocaleString()})</label>
                    </div>
                    <div class="product-quantity-input">
                        <input type="number" id="${qtyId}" name="quantity_${item.name}" value="1" min="1" max="99" disabled>
                        <span>個</span>
                    </div>
                `;
                catDiv.appendChild(itemDiv);
            });
            productListContainer.appendChild(catDiv);
        });

        // レンダリング後にロジックを初期化
        initProductLogic();
    }

    function initProductLogic() {
        productCheckboxes = document.querySelectorAll('input[name="product"]');

        productCheckboxes.forEach(checkbox => {
            checkbox.addEventListener('change', function () {
                const quantityInput = document.getElementById('qty-' + this.id);

                if (this.checked) {
                    if (quantityInput) quantityInput.disabled = false;
                } else {
                    if (quantityInput) {
                        quantityInput.disabled = true;
                        quantityInput.value = 1; // リセット
                    }
                }
                calculateTotal();
            });
        });

        const quantityInputs = document.querySelectorAll('.product-quantity-input input');
        quantityInputs.forEach(input => {
            input.addEventListener('input', calculateTotal);

            // 数量の有効範囲チェック
            input.addEventListener('change', function () {
                if (this.value < 1) this.value = 1;
            });
        });

        calculateTotal();
    }

    // 初回実行
    loadAndRenderProducts();

    // 合計金額を計算する関数
    function calculateTotal() {
        let total = 0;
        const summaryContainer = document.getElementById('selected-products-summary');
        let summaryHtml = '<div class="summary-title">選択中の商品:</div><ul>';
        let hasSelected = false;

        productCheckboxes.forEach(checkbox => {
            if (checkbox.checked) {
                const labelElement = document.querySelector(`label[for="${checkbox.id}"]`);
                const label = labelElement ? labelElement.textContent.split('(')[0].trim() : checkbox.value;
                const price = parseInt(checkbox.getAttribute('data-price'));
                const quantityInput = document.getElementById('qty-' + checkbox.id);
                const quantity = quantityInput ? (parseInt(quantityInput.value) || 0) : 1;

                total += price * quantity;
                summaryHtml += `<li>${label}: ${quantity}個 (¥${price.toLocaleString()})</li>`;
                hasSelected = true;
            }
        });

        summaryHtml += '</ul>';
        if (totalPriceSpan) totalPriceSpan.textContent = total.toLocaleString();

        if (hasSelected) {
            if (summaryContainer) {
                summaryContainer.innerHTML = summaryHtml;
                summaryContainer.style.display = 'block';
            }
        } else {
            if (summaryContainer) summaryContainer.style.display = 'none';
        }
    }

    // フォーム送信処理
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        // 2026-11-05: お取り置きは休止中。再開するときはファイル先頭の RESERVATION_OPEN を true にする
        if (!RESERVATION_OPEN) {
            alert('いまは、お取り置き（予約）を休止しています。お問い合わせは、LINEからお願いします。');
            return;
        }

        // 商品が選択されているかチェック
        const selectedProducts = Array.from(productCheckboxes).filter(cb => cb.checked);
        if (selectedProducts.length === 0) {
            alert('商品を少なくとも1つ選択してください。');
            return;
        }

        // 商品データの収集
        const productList = selectedProducts.map(checkbox => {
            const name = checkbox.value;
            const price = parseInt(checkbox.getAttribute('data-price'));
            const quantityInput = document.getElementById('qty-' + checkbox.id);
            const quantity = quantityInput ? parseInt(quantityInput.value) : 1;
            return { name, price, quantity, subtotal: price * quantity };
        });

        const total = parseInt(totalPriceSpan.textContent.replace(/,/g, ''));

        // フォームデータを取得
        const formData = {
            name: document.getElementById('name').value,
            phone: document.getElementById('phone').value,
            email: document.getElementById('email').value,
            products: productList,
            totalPrice: total,
            pickupDate: document.getElementById('pickup-date').value,
            pickupTime: document.getElementById('pickup-time').value,
            notes: document.getElementById('notes').value,
            // 受付ガード用（GAS側で照合）。secret は公開JSに書く＝秘密ではなく、URLを拾っただけのボット除け
            secret: 'ZymyE65B7WQcWnaR3od8A7xv',
            // 人には見えない欄。ボットが埋めるとGAS側で弾く
            hp: (document.getElementById('hp-field') || {}).value || ''
        };

        // 送信ボタンを無効化
        const submitButton = form.querySelector('button[type="submit"]');
        if (submitButton) {
            submitButton.disabled = true;
            submitButton.textContent = '送信中...';
        }

        try {
            // LINE通知を送信
            await sendLineNotification(formData);

            // 成功メッセージを表示
            if (formContainer) formContainer.style.display = 'none';
            if (successMessage) successMessage.style.display = 'block';

            // フォームをリセット
            form.reset();
            productCheckboxes.forEach(cb => {
                const qtyInput = document.getElementById('qty-' + cb.id);
                if (qtyInput) qtyInput.disabled = true;
            });
            calculateTotal();

        } catch (error) {
            console.error('送信エラー:', error);
            alert('送信に失敗しました。もう一度お試しください。\n\nエラー: ' + error.message);
        } finally {
            // 送信ボタンを再度有効化
            if (submitButton) {
                submitButton.disabled = false;
                submitButton.textContent = '予約を確定する';
            }
        }
    });


    // LINE通知を送信する関数（GAS経由）
    async function sendLineNotification(data) {
        // 設定済みの GAS URL
        const GAS_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbyMT-ZX9lwH-6Grdb-oJvYlXr7lHse0w8MQgHAgZ6sjHcDEblv8uH9_kj1_wAO4W2__/exec';

        console.log('Sending reservation data to GAS:', data);

        try {
            const response = await fetch(GAS_WEBAPP_URL, {
                method: 'POST',
                headers: {
                    'Content-Type': 'text/plain'
                },
                body: JSON.stringify(data)
            });

            if (!response.ok) {
                const errorText = await response.text();
                throw new Error(`サーバーエラー (${response.status}): ${errorText}`);
            }

            const result = await response.json();
            if (result.status !== 'success') {
                throw new Error(result.message || '送信に失敗しました');
            }

            console.log('GAS response:', result);
            return result;
        } catch (fetchError) {
            console.error('Fetch operation failed:', fetchError);
            throw new Error('通知の送信に失敗しました。時間をおいて再度お試しいただくか、LINEからご連絡ください。\n（理由: ' + fetchError.message + '）');
        }
    }

    // 電話番号の自動フォーマット
    const phoneInput = document.getElementById('phone');
    if (phoneInput) {
        phoneInput.addEventListener('input', (e) => {
            let value = e.target.value.replace(/[^\d]/g, '');
            if (value.length > 11) {
                value = value.slice(0, 11);
            }

            // ハイフンを自動挿入
            // 2026-12-31 03・06は2けた、0120は4けたで区切る（通販のページと同じ）
            const sizes = /^0[5789]0/.test(value) ? [3, 4, 4] : /^0120/.test(value) ? [4, 3, 3] : /^0[36]/.test(value) ? [2, 4, 4] : [3, 3, 4];
            const parts = [];
            let i = 0;
            sizes.forEach((n, k) => { if (i < value.length) { parts.push(k === 2 ? value.slice(i) : value.slice(i, i + n)); i += n; } });
            value = parts.join('-');

            e.target.value = value;
        });
    }

    // init
    calculateTotal();
});
