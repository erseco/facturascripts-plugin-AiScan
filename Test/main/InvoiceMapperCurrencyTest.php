<?php

/**
 * This file is part of AiScan plugin for FacturaScripts.
 * Copyright (C) 2026 Ernesto Serrano <info@ernesto.es>
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Lesser General Public License as
 * published by the Free Software Foundation, either version 3 of the
 * License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with this program. If not, see <http://www.gnu.org/licenses/>.
 */

namespace FacturaScripts\Test\Plugins;

use FacturaScripts\Core\Base\MiniLog;
use FacturaScripts\Core\DataSrc\Divisas;
use FacturaScripts\Core\Tools;
use FacturaScripts\Core\Where;
use FacturaScripts\Dinamic\Model\Asiento;
use FacturaScripts\Dinamic\Model\Divisa;
use FacturaScripts\Dinamic\Model\EstadoDocumento;
use FacturaScripts\Dinamic\Model\FacturaProveedor;
use FacturaScripts\Dinamic\Model\FormaPago;
use FacturaScripts\Dinamic\Model\Proveedor;
use FacturaScripts\Dinamic\Model\Serie;
use FacturaScripts\Plugins\AiScan\Lib\InvoiceMapper;
use PHPUnit\Framework\TestCase;

/**
 * Issue #162: invoices are imported in the company currency without converting
 * the extracted amounts. The original currency is kept in the notes and in the
 * import warnings. These tests supersede the #109 conversion expectations.
 */
final class InvoiceMapperCurrencyTest extends TestCase
{
    /** @var FacturaProveedor[] */
    private array $invoicesToDelete = [];

    /** @var Proveedor[] */
    private array $suppliersToDelete = [];

    /** @var FormaPago[] */
    private array $paymentMethodsToDelete = [];

    /** @var Asiento[] */
    private array $accountingEntriesToDelete = [];

    /** @var array<string, array{original: array{tasaconv: float, tasaconvcompra: float}|null}> */
    private array $currenciesTouched = [];

    private string $previousDefaultCurrency = 'EUR';

    public static function setUpBeforeClass(): void
    {
        spl_autoload_register(function (string $class): void {
            if (str_starts_with($class, 'FacturaScripts\\Dinamic\\')) {
                $coreClass = str_replace('\\Dinamic\\', '\\Core\\', $class);
                if (!class_exists($class, false) && class_exists($coreClass)) {
                    class_alias($coreClass, $class);
                }
            }
        }, true, true);
    }

    protected function setUp(): void
    {
        $this->previousDefaultCurrency = (string) Tools::settings('default', 'coddivisa', 'EUR');
    }

    protected function tearDown(): void
    {
        foreach ($this->invoicesToDelete as $invoice) {
            if ($invoice->exists()) {
                foreach ($invoice->getReceipts() as $receipt) {
                    $receipt->delete();
                }
                foreach ($invoice->getLines() as $line) {
                    $line->delete();
                }
                $invoice->delete();
            }
        }

        foreach ($this->accountingEntriesToDelete as $entry) {
            if ($entry->exists()) {
                $entry->delete();
            }
        }

        foreach ($this->suppliersToDelete as $supplier) {
            if ($supplier->exists()) {
                $address = $supplier->getDefaultAddress();
                if ($address->exists()) {
                    $address->delete();
                }
                $supplier->delete();
            }
        }

        foreach ($this->paymentMethodsToDelete as $paymentMethod) {
            if ($paymentMethod->exists()) {
                $paymentMethod->delete();
            }
        }

        // Restore the default before deleting any test currency: a default
        // currency cannot be deleted in FacturaScripts.
        Tools::settingsSet('default', 'coddivisa', $this->previousDefaultCurrency);
        Tools::settingsSave();

        foreach (array_keys($this->currenciesTouched) as $code) {
            $currency = new Divisa();
            if (!$currency->load($code)) {
                continue;
            }

            $original = $this->currenciesTouched[$code]['original'];
            if ($original === null) {
                if (!$currency->isDefault()) {
                    $currency->delete();
                }
                continue;
            }

            $currency->tasaconv = $original['tasaconv'];
            $currency->tasaconvcompra = $original['tasaconvcompra'];
            $currency->save();
        }

        Divisas::clear();
        MiniLog::clear();
    }

    public function testEurInvoiceIntoEurCompanyKeepsEurWithoutCurrencyWarning(): void
    {
        $this->setDefaultCurrency('EUR');

        $result = $this->mapInvoice(['currency' => 'EUR']);
        $invoice = $this->loadInvoice($result);

        $this->assertSame('EUR', $invoice->coddivisa);
        $this->assertEqualsWithDelta(1.0, (float) $invoice->tasaconv, 0.00001);
        $this->assertSame([], $result['warnings']);
        $this->assertSame('', $invoice->observaciones);
        $this->assertEqualsWithDelta(100.0, (float) $invoice->total, 0.0001);
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function foreignCurrencyProvider(): array
    {
        return [
            'USD' => ['USD'],
            'GBP' => ['GBP'],
        ];
    }

    /** @dataProvider foreignCurrencyProvider */
    #[\PHPUnit\Framework\Attributes\DataProvider('foreignCurrencyProvider')]
    public function testForeignCurrencyIsImportedInCompanyCurrencyWithoutConversion(string $currencyCode): void
    {
        $this->setDefaultCurrency('EUR');
        $this->ensureCurrency($currencyCode, 1.25, 1.1);

        $result = $this->mapInvoice([
            'currency' => $currencyCode,
            'summary' => 'Office supplies',
        ]);
        $invoice = $this->loadInvoice($result);
        $lines = $invoice->getLines();

        $this->assertSame('EUR', $invoice->coddivisa);
        $this->assertEqualsWithDelta(1.0, (float) $invoice->tasaconv, 0.00001);
        $this->assertCount(1, $lines);
        $this->assertEqualsWithDelta(100.0, (float) $lines[0]->pvpunitario, 0.0001);
        $this->assertEqualsWithDelta(100.0, (float) $invoice->total, 0.0001);
        $this->assertStringContainsString('Office supplies', $invoice->observaciones);
        $this->assertStringContainsString($currencyCode, $invoice->observaciones);
        $this->assertContains($this->mismatchWarning($currencyCode, 'EUR'), $result['warnings']);
        $this->assertTrue(
            $invoice->getStatus()->editable,
            'A foreign-currency invoice must stay editable for review'
        );
    }

    public function testEurInvoiceIntoNonEurCompanyUsesCompanyCurrency(): void
    {
        $this->ensureCurrency('USD', 1.1, 1.2);
        $this->setDefaultCurrency('USD');

        $result = $this->mapInvoice(['currency' => 'EUR']);
        $invoice = $this->loadInvoice($result);

        $this->assertSame('USD', $invoice->coddivisa);
        $this->assertEqualsWithDelta(1.2, (float) $invoice->tasaconv, 0.00001);
        $this->assertEqualsWithDelta(100.0, (float) $invoice->total, 0.0001);
        $this->assertStringContainsString('EUR', $invoice->observaciones);
        $this->assertContains($this->mismatchWarning('EUR', 'USD'), $result['warnings']);
    }

    public function testMissingCurrencyUsesCompanyCurrencyWithoutWarning(): void
    {
        $this->setDefaultCurrency('EUR');

        $result = $this->mapInvoice([]);
        $invoice = $this->loadInvoice($result);

        $this->assertSame('EUR', $invoice->coddivisa);
        $this->assertSame([], $result['warnings']);
        $this->assertSame('', $invoice->observaciones);
    }

    public function testEmptyCurrencyUsesCompanyCurrencyWithoutWarning(): void
    {
        $this->setDefaultCurrency('EUR');

        $result = $this->mapInvoice(['currency' => '']);
        $invoice = $this->loadInvoice($result);

        $this->assertSame('EUR', $invoice->coddivisa);
        $this->assertSame([], $result['warnings']);
        $this->assertSame('', $invoice->observaciones);
    }

    public function testLowercaseCurrencyIsNormalized(): void
    {
        $this->setDefaultCurrency('EUR');
        $this->ensureCurrency('USD', 1.25, 1.1);

        $result = $this->mapInvoice(['currency' => ' usd ']);
        $invoice = $this->loadInvoice($result);

        $this->assertSame('EUR', $invoice->coddivisa);
        $this->assertContains($this->mismatchWarning('USD', 'EUR'), $result['warnings']);
        $this->assertStringContainsString('USD', $invoice->observaciones);
        $this->assertStringNotContainsString('usd', $invoice->observaciones);
    }

    public function testUnknownCurrencyWarnsAndUsesCompanyCurrency(): void
    {
        $this->setDefaultCurrency('EUR');

        $result = $this->mapInvoice(['currency' => 'XQZ']);
        $invoice = $this->loadInvoice($result);

        $this->assertSame('EUR', $invoice->coddivisa);
        $this->assertContains(
            Tools::lang()->trans('aiscan-unknown-currency', ['%currency%' => 'XQZ']),
            $result['warnings']
        );
        $this->assertContains($this->mismatchWarning('XQZ', 'EUR'), $result['warnings']);
        $this->assertStringContainsString('XQZ', $invoice->observaciones);
    }

    public function testNonUnitForeignRateDoesNotConvertAmounts(): void
    {
        $this->setDefaultCurrency('EUR');
        $this->ensureCurrency('ZZP', 4.3215, 4.25);

        $result = $this->mapInvoice(['currency' => 'ZZP']);
        $invoice = $this->loadInvoice($result);
        $line = $invoice->getLines()[0];

        $this->assertSame('EUR', $invoice->coddivisa);
        $this->assertEqualsWithDelta(1.0, (float) $invoice->tasaconv, 0.00001);
        $this->assertEqualsWithDelta(100.0, (float) $line->pvpunitario, 0.0001);
        $this->assertEqualsWithDelta(100.0, (float) $invoice->total, 0.0001);
        $this->assertEqualsWithDelta(
            (float) $invoice->total,
            (float) $invoice->totaleuros,
            0.0001,
            'Accounting total in euros must match the unconverted total for an EUR company'
        );
    }

    public function testObservationsPreserveSummaryPaymentTermsAndNotes(): void
    {
        $this->setDefaultCurrency('EUR');
        $this->ensureCurrency('USD', 1.2, 1.1);

        $result = $this->mapInvoice([
            'currency' => 'USD',
            'summary' => 'Summary text',
            'payment_terms' => 'Net 30',
            'notes' => 'Manual note',
        ]);
        $invoice = $this->loadInvoice($result);

        $this->assertStringContainsString('Summary text', $invoice->observaciones);
        $this->assertStringContainsString('Net 30', $invoice->observaciones);
        $this->assertStringContainsString('Manual note', $invoice->observaciones);
        $this->assertStringContainsString('USD', $invoice->observaciones);
    }

    public function testReimportDoesNotDuplicateCurrencyObservation(): void
    {
        $this->setDefaultCurrency('EUR');
        $this->ensureCurrency('USD', 1.2, 1.1);
        $supplier = $this->createSupplier();

        $first = $this->mapInvoice(
            ['currency' => 'USD', 'summary' => 'Reimported invoice'],
            [],
            null,
            'lines',
            false,
            $supplier
        );
        $invoice = $this->loadInvoice($first);
        $invoiceId = (int) $invoice->idfactura;

        $second = $this->mapInvoice(
            ['currency' => 'USD', 'summary' => 'Reimported invoice'],
            [],
            $invoiceId,
            'lines',
            false,
            $supplier
        );
        $this->assertTrue($second['success'], implode('; ', $second['errors'] ?? []));

        $reloaded = new FacturaProveedor();
        $this->assertTrue($reloaded->loadFromCode($invoiceId));
        $this->assertSame(1, substr_count($reloaded->observaciones, 'USD'));
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function importModeProvider(): array
    {
        return [
            'detailed lines' => ['lines'],
            'total only' => ['total'],
        ];
    }

    /** @dataProvider importModeProvider */
    #[\PHPUnit\Framework\Attributes\DataProvider('importModeProvider')]
    public function testAmountsArePreservedInBothImportModes(string $importMode): void
    {
        $this->setDefaultCurrency('EUR');
        $this->ensureCurrency('USD', 1.5, 1.4);

        $lines = $importMode === 'lines'
            ? [['description' => 'Item', 'quantity' => 1, 'unit_price' => 100, 'tax_rate' => 21]]
            : [];

        $result = $this->mapInvoice([
            'currency' => 'USD',
            'subtotal' => 100.0,
            'tax_amount' => 21.0,
            'total' => 121.0,
            'summary' => 'Total mode',
        ], $lines, null, $importMode);

        $invoice = $this->loadInvoice($result);

        $this->assertSame('EUR', $invoice->coddivisa);
        $this->assertEqualsWithDelta(100.0, (float) $invoice->neto, 0.0001);
        $this->assertEqualsWithDelta(121.0, (float) $invoice->total, 0.0001);
    }

    public function testReceiptsUseCompanyCurrencyAndUnconvertedAmount(): void
    {
        $this->setDefaultCurrency('EUR');
        $this->ensureCurrency('USD', 1.3, 1.2);
        $paymentMethod = $this->createPaymentMethod();

        $result = $this->mapInvoice([
            'currency' => 'USD',
            'codpago' => $paymentMethod->codpago,
        ]);
        $invoice = $this->loadInvoice($result);
        $receipts = $invoice->getReceipts();

        $this->assertNotEmpty($receipts);
        foreach ($receipts as $receipt) {
            $this->assertSame('EUR', $receipt->coddivisa);
            $this->assertEqualsWithDelta(100.0, (float) $receipt->importe, 0.0001);
        }
    }

    public function testFailedReimportKeepsPreviousCurrencyObservationsAndTotal(): void
    {
        $this->setDefaultCurrency('EUR');
        $this->ensureCurrency('USD', 1.2, 1.1);
        $this->ensureCurrency('GBP', 1.3, 1.4);
        $supplier = $this->createSupplier();

        $first = $this->mapInvoice(
            ['currency' => 'USD', 'summary' => 'Original note'],
            [],
            null,
            'lines',
            false,
            $supplier
        );
        $invoice = $this->loadInvoice($first);
        $invoiceId = (int) $invoice->idfactura;
        $originalTotal = (float) $invoice->total;

        $failed = $this->mapInvoice(
            [
                'currency' => 'GBP',
                'summary' => 'This must not persist',
                'number' => 'SHOULD-NOT-PERSIST',
            ],
            [[
                'description' => 'Broken line',
                'quantity' => 1,
                'unit_price' => INF,
                'tax_rate' => 0,
            ]],
            $invoiceId,
            'lines',
            false,
            $supplier
        );
        $this->assertFalse($failed['success']);

        $reloaded = new FacturaProveedor();
        $this->assertTrue($reloaded->loadFromCode($invoiceId));

        $this->assertSame('EUR', $reloaded->coddivisa);
        $this->assertSame(1, substr_count($reloaded->observaciones, 'USD'));
        $this->assertStringNotContainsString('GBP', $reloaded->observaciones);
        $this->assertStringNotContainsString('This must not persist', $reloaded->observaciones);
        $this->assertEqualsWithDelta($originalTotal, (float) $reloaded->total, 0.0001);
    }

    public function testAlreadyAccountedInvoiceKeepsItsCurrency(): void
    {
        $this->setDefaultCurrency('EUR');
        $this->ensureCurrency('USD', 1.2, 1.1);
        $supplier = $this->createSupplier();

        $first = $this->mapInvoice(['currency' => 'EUR'], [], null, 'lines', false, $supplier);
        $invoice = $this->loadInvoice($first);
        $this->makeEditable($invoice);
        $this->createAccountingEntry($invoice);
        $invoiceId = (int) $invoice->idfactura;

        $result = $this->mapInvoice(
            ['currency' => 'USD', 'summary' => 'Accounted reimport'],
            [],
            $invoiceId,
            'lines',
            false,
            $supplier
        );
        $this->assertTrue($result['success'], implode('; ', $result['errors'] ?? []));
        $this->assertContains(
            Tools::lang()->trans('aiscan-currency-accounted-not-changed', ['%currency%' => 'EUR']),
            $result['warnings']
        );

        $reloaded = new FacturaProveedor();
        $this->assertTrue($reloaded->loadFromCode($invoiceId));
        $this->assertSame('EUR', $reloaded->coddivisa);
    }

    public function testCompanyCurrencyFallsBackToSettingWhenCurrencyIsNotInstalled(): void
    {
        Tools::settingsSet('default', 'coddivisa', 'ZZY');
        Tools::settingsSave();
        Divisas::clear();

        $method = new \ReflectionMethod(InvoiceMapper::class, 'companyCurrencyCode');
        $method->setAccessible(true);

        $this->assertSame('ZZY', $method->invoke(new InvoiceMapper()));
    }

    public function testNonScalarCurrencyIsIgnored(): void
    {
        $this->setDefaultCurrency('EUR');

        $result = $this->mapInvoice(['currency' => ['USD']]);
        $invoice = $this->loadInvoice($result);

        $this->assertSame('EUR', $invoice->coddivisa);
        $this->assertSame('', $invoice->observaciones);
    }

    private function mapInvoice(
        array $invoiceData,
        array $lines = [],
        ?int $invoiceId = null,
        string $importMode = 'lines',
        bool $updateStockPurchaseData = false,
        ?Proveedor $supplier = null
    ): array {
        $supplier = $supplier ?? $this->createSupplier();

        $data = [
            'invoice' => array_merge([
                'number' => 'CUR-' . mt_rand(100000, 999999),
                'issue_date' => '2026-06-01',
            ], $invoiceData),
            'supplier' => [
                'matched_supplier_id' => $supplier->codproveedor,
                'match_status' => 'matched',
            ],
            'lines' => $lines,
        ];

        if ($importMode === 'lines' && $lines === []) {
            $data['lines'] = [[
                'description' => 'Test item',
                'quantity' => 1,
                'unit_price' => 100,
                'tax_rate' => 0,
            ]];
        }

        $result = (new InvoiceMapper())->mapToInvoice(
            $data,
            $invoiceId,
            $importMode,
            $updateStockPurchaseData
        );

        if ($result['success'] && $invoiceId === null) {
            $invoice = new FacturaProveedor();
            if ($invoice->loadFromCode($result['invoice_id'])) {
                $this->invoicesToDelete[] = $invoice;
            }
        }

        return $result;
    }

    private function loadInvoice(array $result): FacturaProveedor
    {
        $this->assertTrue($result['success'], implode('; ', $result['errors'] ?? []));

        $invoice = new FacturaProveedor();
        $this->assertTrue($invoice->loadFromCode($result['invoice_id']), 'Could not reload the invoice');

        return $invoice;
    }

    private function mismatchWarning(string $currency, string $companyCurrency): string
    {
        return Tools::lang()->trans('aiscan-currency-mismatch-warning', [
            '%currency%' => $currency,
            '%companyCurrency%' => $companyCurrency,
        ]);
    }

    private function setDefaultCurrency(string $code, ?float $rate = null, ?float $purchaseRate = null): void
    {
        $this->ensureCurrency($code, $rate, $purchaseRate);
        Tools::settingsSet('default', 'coddivisa', $code);
        Tools::settingsSave();
    }

    private function ensureCurrency(string $code, ?float $rate = null, ?float $purchaseRate = null): void
    {
        $currency = new Divisa();
        $exists = $currency->load($code);

        if (!$exists) {
            $currency->coddivisa = $code;
            $currency->descripcion = 'AiScan test currency ' . $code;
            $currency->simbolo = $code;
            $currency->tasaconv = 1.0;
            $currency->tasaconvcompra = 1.0;
        }

        if (!isset($this->currenciesTouched[$code])) {
            $this->currenciesTouched[$code] = [
                'original' => $exists ? [
                    'tasaconv' => (float) $currency->tasaconv,
                    'tasaconvcompra' => (float) $currency->tasaconvcompra,
                ] : null,
            ];
        }

        if ($rate !== null) {
            $currency->tasaconv = $rate;
        }
        if ($purchaseRate !== null) {
            $currency->tasaconvcompra = $purchaseRate;
        }

        if (!$exists || $rate !== null || $purchaseRate !== null) {
            $this->assertTrue($currency->save(), 'Could not save test currency ' . $code);
        }

        Divisas::clear();
    }

    private function makeEditable(FacturaProveedor $invoice): void
    {
        if ($invoice->getStatus()->editable) {
            return;
        }

        $where = [Where::eq('tipodoc', 'FacturaProveedor'), Where::eq('editable', true)];
        foreach ((new EstadoDocumento())->all($where, [], 0, 1) as $status) {
            $invoice->idestado = $status->idestado;
            $this->assertTrue($invoice->save(), 'Could not make the invoice editable');
            return;
        }

        $this->markTestSkipped('No editable status for supplier invoices.');
    }

    private function createAccountingEntry(FacturaProveedor $invoice): void
    {
        $entry = new Asiento();
        $entry->concepto = 'AiScan currency test';
        $entry->fecha = $invoice->fecha;
        $entry->idempresa = $invoice->idempresa;

        if (false === $entry->save()) {
            $this->markTestSkipped('No accounting exercise available for the accounted-invoice test.');
        }

        $invoice->idasiento = $entry->idasiento;
        $this->assertTrue($invoice->save(), 'Could not link the accounting entry');
        $this->accountingEntriesToDelete[] = $entry;
    }

    private function createPaymentMethod(): FormaPago
    {
        $method = new FormaPago();
        $method->codpago = 'T' . mt_rand(1000, 9999);
        $method->descripcion = 'AiScan currency test';
        $method->activa = true;
        $this->assertTrue($method->save(), 'Could not create the test payment method');
        $this->paymentMethodsToDelete[] = $method;

        return $method;
    }

    private function createSupplier(): Proveedor
    {
        $supplier = new Proveedor();
        $supplier->nombre = 'AiScan Currency ' . mt_rand(10000, 99999);
        $supplier->razonsocial = $supplier->nombre;
        $supplier->cifnif = 'Z' . mt_rand(10000000, 99999999);
        $supplier->personafisica = false;
        // A freshly installed test database may have no payment methods, and
        // codpago is required.
        $supplier->codpago = $this->createPaymentMethod()->codpago;

        $series = (new Serie())->all([], [], 0, 1);
        if (empty($series)) {
            $newSerie = new Serie();
            $newSerie->codserie = 'A';
            $newSerie->descripcion = 'Serie A';
            $newSerie->save();
            $series = [$newSerie];
        }
        $supplier->codserie = $series[0]->codserie;

        $this->assertTrue($supplier->save(), 'Could not create the test supplier');
        $this->suppliersToDelete[] = $supplier;

        return $supplier;
    }
}
